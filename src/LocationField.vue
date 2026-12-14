<script setup lang="ts">
import {computed} from 'vue';
import {locationSuggestions, type LocationField} from '../shared/location-context';
import type {Database, LocationKind} from '../shared/types';

const props = defineProps<{db: Database; field: LocationField; kind?: LocationKind; modelValue: string; label: string}>();
const emit = defineEmits<{'update:modelValue': [value: string]}>();
const choices = computed(() => locationSuggestions(props.db, props.field, props.kind));
</script>

<template>
  <v-combobox :model-value="modelValue" :label="label" :items="choices"
    :return-object="false" clearable hide-no-data autocomplete="off"
    placeholder="Choose a suggestion or type a new value"
    @update:model-value="value => emit('update:modelValue', value ?? '')" />
</template>
