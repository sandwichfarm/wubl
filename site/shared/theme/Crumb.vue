<script setup lang="ts">
// "SECTION › PAGE" above the title: the same trail the BreadcrumbList JSON-LD gives.
import { computed } from 'vue';
import { useData } from 'vitepress';
const { theme, page, frontmatter } = useData();
const section = computed(() => {
  const rel = page.value.relativePath;
  for (const g of theme.value.sidebar ?? []) for (const it of g.items ?? []) {
    const link = String(it.link ?? '').replace(/^\//, '').replace(/\.html$/, '');
    if (link && (rel === `${link}.md` || rel === `${link}index.md`)) return g.text;
  }
  return '';
});
</script>
<template>
  <p v-if="section" class="wubl-crumb">{{ section }}<span v-if="frontmatter.generated"> · generated from the source</span></p>
</template>
