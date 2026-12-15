<script setup lang="ts">
// The status bar, as in the studio: what this page was built from, and where the machine-readable copies are.
import { computed } from 'vue';
import { useData, withBase } from 'vitepress';
const { theme, page } = useData();
const twin = computed(() => withBase(page.value.relativePath));
</script>
<template>
  <footer class="wubl-status" aria-label="Build status">
    <span><span class="dot" aria-hidden="true">●</span> {{ theme.wubl.suite === 'guide' ? 'GUIDE' : 'DEV' }} · BUILT FROM main @ {{ theme.wubl.sha }}</span>
    <span>PROTOCOL {{ theme.wubl.protocol }}</span>
    <span><a :href="twin">THIS PAGE AS MARKDOWN</a> · <a :href="withBase('llms.txt')">LLMS.TXT</a></span>
  </footer>
</template>
