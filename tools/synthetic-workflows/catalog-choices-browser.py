"""Check hardware choice settings and editors against an isolated, built Workbench.

Requires Node 26, Python Playwright and Chromium. BENCH_TEST_NODE and
BENCH_TEST_CHROMIUM override executable discovery.
"""
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


def select(page, field, title):
    field.press('Enter')
    page.get_by_role('option', name=title, exact=True).click()


def reject_dialog(page, action, message):
    seen = []

    def reject(dialog):
        seen.append(dialog.message)
        dialog.dismiss()

    page.once('dialog', reject)
    action()
    assert seen == [message], seen


def assert_native_close_denied(page):
    assert page.evaluate('window.__pcWorkbenchCanClose()') is False


root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='catalog-choices-browser-') as directory:
    work = Path(directory)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    base = f'http://127.0.0.1:{port}'
    config = work / 'config.json'
    config.write_text(json.dumps({'version': 1, 'dataDir': str(work / 'data'), 'port': port}))
    env = dict(os.environ, BENCH_CONFIG_FILE=str(config), BENCH_USER_SETTINGS_FILE=str(work / 'user.json'),
               BENCH_CACHE_DIR=str(work / 'cache'), BENCH_DATA_DIR=str(work / 'data'), PORT=str(port))
    server = subprocess.Popen([os.environ.get('BENCH_TEST_NODE') or shutil.which('node'), '.standalone/server.cjs'],
                              cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def read(path):
        with urlopen(base + path, timeout=5) as response:
            return json.load(response)

    try:
        for _ in range(100):
            try:
                initial = read('/api/state')
                break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError('Workbench stopped during startup')
                time.sleep(.1)
        else:
            raise RuntimeError('Workbench did not start')

        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ.get('BENCH_TEST_CHROMIUM') or shutil.which('chromium'),
                                                 headless=True, args=['--no-sandbox'])
            primary = browser.new_page(viewport={'width': 1450, 'height': 1050})
            secondary = browser.new_page(viewport={'width': 390, 'height': 844})
            preview_session = browser.new_page(viewport={'width': 1450, 'height': 1050})
            errors = []
            for page in (primary, secondary, preview_session):
                page.set_default_timeout(10000)
                page.on('pageerror', lambda error: errors.append(str(error)))

            def settings(page):
                page.goto(base + '/#/settings')
                section = page.get_by_role('region', name='Hardware choice lists')
                expect(section.get_by_role('heading', name='Hardware choice lists')).to_be_visible()
                return section, section.get_by_label('Choice list', exact=True), section.get_by_label('Suggested values', exact=True)

            def save(section, title):
                section.get_by_role('button', name='Save choices', exact=True).click()
                expect(section.get_by_role('status').get_by_text(f'{title} saved.', exact=True)).to_be_visible()

            section, list_field, entry = settings(primary)
            examples = [('Memory types', 'Future DDR', 'memoryType', ['Future DDR']),
                        ('Motherboard form factors', 'Future Board Form', 'formFactor', ['Future Board Form']),
                        ('Supported operating systems', 'Future OS', 'supportedOS', ['Future OS']),
                        ('M.2 lengths (mm)', '96\n105', 'm2Lengths', [96, 105]),
                        ('PCIe bifurcation modes', 'x2/x2/x4', 'bifurcationModes', ['x2/x2/x4'])]
            for title, value, key, expected in examples:
                select(primary, list_field, title)
                if key == 'm2Lengths':
                    entry.fill('96.5')
                    section.get_by_role('button', name='Save choices').press('Enter')
                    expect(section.get_by_text(re.compile('Use whole millimetres'))).to_be_visible()
                    expect(entry).to_be_focused()
                entry.fill(value)
                save(section, title)
                assert read('/api/catalog/choices')['choices'][key] == expected
            select(primary, list_field, 'CPU sockets')
            state_api = '**/api/state'
            toolbar = primary.get_by_role('button', name='Reload workspace', exact=True)
            for status in (200, 503):
                before = read('/api/state')
                requested = []
                primary.route(state_api, lambda route: requested.append(route))
                with primary.expect_request(state_api):
                    toolbar.click()
                expect(primary.get_by_role('status').get_by_text('Loading workspace…')).to_be_visible()
                expect(toolbar).to_be_disabled()
                expect(entry).to_have_count(0)
                assert len(requested) == 1
                requested[0].fulfill(status=status, json=before if status == 200 else {'error': 'Reload temporarily unavailable.'})
                primary.unroute(state_api)
                if status == 503:
                    expect(primary.get_by_role('alert').get_by_text('Reload temporarily unavailable.', exact=False)).to_be_visible()
                    primary.get_by_role('button', name='Retry', exact=True).click()
                expect(entry).to_have_value(re.compile('AM5'))
                assert read('/api/state') == before
            other, _, other_entry = settings(secondary)
            preview_session.goto(base + '/#/data')
            preview_session.get_by_label('JSON backup', exact=True).set_input_files({
                'name': 'workspace.json', 'mimeType': 'application/json',
                'buffer': json.dumps(read('/api/backup')).encode(),
            })
            held_preview = []
            preview_api = '**/api/restore/preview'
            preview_session.route(preview_api, lambda route: held_preview.append(route))
            with preview_session.expect_request(preview_api):
                preview_session.get_by_role('button', name='Validate & preview', exact=True).click()
            preview_section, _, preview_entry = settings(preview_session)
            expect(preview_entry).to_have_value(re.compile('AM5'))

            entry.fill('Test socket\ntest socket')
            section.get_by_role('button', name='Save choices').click()
            expect(section.get_by_role('alert').get_by_text('CPU sockets: Duplicate value “test socket”.', exact=True)).to_be_visible()
            expect(entry).to_be_focused()
            reject_dialog(primary, lambda: select(primary, list_field, 'Memory types'), 'Discard unsaved hardware choice changes?')
            expect(entry).to_have_value('Test socket\ntest socket')
            reject_dialog(primary, lambda: primary.get_by_role('button', name='Component catalog', exact=True).click(), 'Discard unsaved settings?')
            expect(primary).to_have_url(base + '/#/settings')
            reject_dialog(primary, lambda: assert_native_close_denied(primary), 'Discard unsaved changes and close PC Workbench?')
            with primary.expect_event('dialog') as pending_unload:
                primary.evaluate('() => window.setTimeout(() => window.location.reload(), 0)')
            unload = pending_unload.value
            assert unload.type == 'beforeunload'
            unload.dismiss()
            expect(entry).to_have_value('Test socket\ntest socket')
            section.get_by_role('button', name='Discard changes').click()
            expect(entry).to_have_value(re.compile('AM5'))
            assert primary.evaluate('window.__pcWorkbenchCanClose()') is True
            entry.fill('Temporary list switch')
            primary.once('dialog', lambda prompt: prompt.accept())
            select(primary, list_field, 'Memory types')
            expect(entry).to_have_value('Future DDR')
            select(primary, list_field, 'CPU sockets')
            expect(entry).to_have_value(re.compile('AM5'))
            entry.fill('Unsaved Socket')
            primary.once('dialog', lambda prompt: prompt.accept())
            primary.get_by_role('button', name='Component catalog', exact=True).click()
            expect(primary).to_have_url(base + '/#/catalog/components')
            assert 'socket' not in read('/api/catalog/choices')['choices']
            section, list_field, entry = settings(primary)
            expect(entry).to_have_value(re.compile('AM5'))

            entry.fill('Temporary Socket')
            socket_api = '**/api/catalog/choices/socket'
            held = []
            primary.route(socket_api, lambda route: held.append(route))
            with primary.expect_request(socket_api):
                section.get_by_role('button', name='Save choices').click()
            expect(section).to_have_attribute('aria-busy', 'true')
            close_prompts = []

            def record_prompt(prompt):
                close_prompts.append(prompt.message)
                prompt.dismiss()

            primary.on('dialog', record_prompt)
            assert_native_close_denied(primary)
            assert not close_prompts
            primary.remove_listener('dialog', record_prompt)
            assert len(held) == 1
            held[0].fulfill(status=500, json={'error': 'Temporary test failure.'})
            expect(section.get_by_role('alert').get_by_text('Temporary test failure.')).to_be_visible()
            expect(entry).to_have_value('Temporary Socket')
            primary.unroute(socket_api)
            other_entry.fill('Future Socket')
            save(section, 'CPU sockets')
            other.get_by_role('button', name='Save choices').click()
            expect(other.get_by_text('The workspace changed after you opened this list. Your edits are still here.')).to_be_visible()
            expect(other.get_by_role('alert').filter(has_text='The workspace changed')).to_be_focused()
            expect(other_entry).to_have_value('Future Socket')
            expect(other.get_by_role('button', name='Save choices')).to_be_disabled()
            state_reads = []

            def fail_state(route):
                state_reads.append(route.request.url)
                route.fulfill(status=503, json={'error': 'Workspace temporarily unavailable.'})

            secondary.route(state_api, fail_state)
            other.get_by_role('button', name='Review current choices').click()
            expect(other.get_by_role('alert').get_by_text('Workspace temporarily unavailable.')).to_be_visible()
            expect(other_entry).to_have_value('Future Socket')
            expect(other.get_by_role('button', name='Save choices')).to_be_disabled()
            assert len(state_reads) == 1
            secondary.unroute(state_api)
            other.get_by_role('button', name='Review current choices').click()
            expect(other.get_by_label('Current saved values')).to_have_value('Temporary Socket')
            expect(other.get_by_label('Current saved values')).to_be_focused()
            assert other.evaluate('(section) => section.scrollWidth <= section.clientWidth')
            other.get_by_role('button', name='Keep my edits').click()
            assert read('/api/catalog/choices')['choices']['socket'] == ['Temporary Socket']
            secondary.route(state_api, fail_state)
            save(other, 'CPU sockets')
            assert len(state_reads) == 1, 'Saving should publish the committed workspace directly'
            secondary.unroute(state_api)
            assert read('/api/catalog/choices')['choices'] == {key: expected for _, _, key, expected in examples} | {'socket': ['Future Socket']}
            assert len(held_preview) == 1
            with preview_session.expect_response(preview_api) as late_preview:
                held_preview[0].continue_()
            latest_revision = read('/api/state')['revision']
            assert late_preview.value.status == 200
            assert late_preview.value.headers['x-workspace-revision'] == latest_revision
            preview_entry.fill('Stale preview socket')
            with preview_session.expect_response(socket_api) as late_save:
                preview_section.get_by_role('button', name='Save choices').click()
            assert late_save.value.status == 409
            assert late_save.value.request.headers['if-match'] != latest_revision
            expect(preview_entry).to_have_value('Stale preview socket')
            assert read('/api/catalog/choices')['choices']['socket'] == ['Future Socket']

            entry.fill('Discarded Socket')
            section.get_by_role('button', name='Save choices').click()
            expect(section.get_by_role('button', name='Review current choices')).to_be_visible()
            section.get_by_role('button', name='Review current choices').click()
            expect(section.get_by_label('Current saved values')).to_have_value('Future Socket')
            section.get_by_role('button', name='Use current choices').click()
            expect(entry).to_have_value('Future Socket')
            expect(section.get_by_role('button', name='Save choices')).to_be_disabled()
            secondary.set_viewport_size({'width': 1450, 'height': 1050})

            def route_to(hash_value):
                secondary.evaluate('(route) => location.hash = route', hash_value)
                expect(secondary).to_have_url(base + '/' + hash_value)

            def editor(record):
                route_to(f'#/catalog/components?edit=component&record={record}')
                dialog = secondary.get_by_role('dialog')
                expect(dialog).to_be_visible()
                return dialog

            def close_editor(dialog):
                def accept(prompt):
                    prompt.accept()

                secondary.on('dialog', accept)
                try:
                    dialog.get_by_role('button', name='Cancel', exact=True).click()
                    expect(dialog).not_to_be_visible()
                finally:
                    secondary.remove_listener('dialog', accept)

            for record, label in [('cpu', 'CPU socket'), ('board-atx', 'CPU socket'), ('cooler', 'Supported sockets')]:
                dialog = editor(record)
                if record == 'cooler':
                    dialog.get_by_role('tab', name='Physical', exact=True).click()
                field = dialog.get_by_label(label, exact=True)
                field.fill('Future')
                secondary.get_by_role('option', name='Future Socket', exact=True).click()
                if label == 'CPU socket':
                    expect(field).to_have_value('Future Socket')
                else:
                    expect(dialog.get_by_text('Future Socket', exact=True)).to_be_visible()
                close_editor(dialog)
            dialog = editor('board-atx')
            board_form = dialog.get_by_label('Form factor', exact=True)
            board_form.fill('Future Board')
            secondary.get_by_role('option', name='Future Board Form', exact=True).click()
            expect(board_form).to_have_value('Future Board Form')
            close_editor(dialog)
            dialog = editor('psu')
            psu_form = dialog.get_by_label('PSU form factor', exact=True)
            psu_form.fill('')
            psu_form.press('ArrowDown')
            expect(secondary.get_by_role('option', name='ATX', exact=True)).to_be_visible()
            expect(secondary.get_by_role('option', name='Future Board Form', exact=True)).to_have_count(0)
            psu_form.press('Escape')
            close_editor(dialog)
            assert read('/api/state')['components'] == initial['components']

            pc_id = initial['pcs'][0]['id']
            route_to(f'#/pcs/{pc_id}/inspection')
            inspection = secondary.get_by_role('region', name='PC inspection')
            inspection.get_by_role('button', name='Record a found part').click()
            inspection.get_by_role('button', name='Create catalog model').click()
            select(secondary, inspection.get_by_label('Category', exact=True), 'CPU')
            field = inspection.get_by_label('CPU socket', exact=True)
            field.fill('Future')
            secondary.get_by_role('option', name='Future Socket', exact=True).click()
            expect(field).to_have_value('Future Socket')
            secondary.once('dialog', lambda prompt: prompt.accept())
            route_to('#/settings')
            expect(other_entry).to_have_value('Future Socket')
            other.get_by_role('button', name='Restore built-in choices').click()
            assert read('/api/catalog/choices')['choices']['socket'] == ['Future Socket']
            save(other, 'CPU sockets')
            assert 'socket' not in read('/api/catalog/choices')['choices']
            expect(other_entry).to_have_value(re.compile('AM5'))

            dialog = editor('cpu')
            field = dialog.get_by_label('CPU socket', exact=True)
            field.fill('Temporary Socket')
            expect(secondary.get_by_role('option', name='Temporary Socket', exact=True)).to_have_count(0)
            field.press('Enter')
            secondary.route(state_api, fail_state)
            dialog.get_by_role('button', name='Save component', exact=True).click()
            expect(dialog).not_to_be_visible()
            secondary.unroute(state_api)
            committed = next(record for record in read('/api/state')['components'] if record['id'] == 'cpu')
            assert committed['specs']['socket'] == 'Temporary Socket'
            dialog = editor('cpu')
            previous_cpu = next(record for record in initial['components'] if record['id'] == 'cpu')
            expect(dialog.get_by_label('CPU socket', exact=True)).to_have_value(previous_cpu['specs']['socket'])
            dialog.get_by_label('Model / part number', exact=True).fill('Stale model change')
            with secondary.expect_response('**/api/components/cpu') as stale_component_save:
                dialog.get_by_role('button', name='Save component', exact=True).click()
            assert stale_component_save.value.status == 409
            assert next(record for record in read('/api/state')['components'] if record['id'] == 'cpu') == committed
            close_editor(dialog)
            secondary.get_by_role('button', name='Reload workspace', exact=True).click()
            expect(secondary.get_by_role('button', name='Reload workspace', exact=True)).to_be_enabled()
            dialog = editor('cooler')
            dialog.get_by_role('tab', name='Physical', exact=True).click()
            dialog.get_by_label('Supported sockets', exact=True).fill('Temporary')
            expect(secondary.get_by_role('option', name='Temporary Socket', exact=True)).to_be_visible()
            close_editor(dialog)
            assert not errors, errors
            browser.close()
        print('PASS six choice lists, catalog and inspection suggestions, validation, reset, navigation and close, and delayed or failed refresh recovery.')
    finally:
        server.terminate()
        server.wait(timeout=10)
