<script setup lang="ts">
import { useData } from 'vitepress';
const { theme } = useData();
</script>
<template><span class="wubl-badge">{{ theme.wubl.badge }}</span></template>
