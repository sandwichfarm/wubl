<script lang="ts">
  // OpenAI's "Continue with ChatGPT" button (black, full label). The mark is a neutral stand-in until OpenAI's
  // approved ChatGPT logo asset is added: the docs require approved branding and do not publish the file.
  let { onclick, small = false }: { onclick: () => void; small?: boolean } = $props();
</script>

<button class="cgpt" class:sm={small} data-chatgpt-signin {onclick}><span class="logo" aria-hidden="true"></span>Continue with ChatGPT</button>

<style>
  .cgpt { display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 30px; padding: 0 14px; border-radius: 15px; background: #000; color: #fff; border: 1px solid #3a3a44; font: 600 12px var(--sans); cursor: pointer; }
  .cgpt:focus-visible { outline: 2px solid var(--orange); outline-offset: 2px; }
  .cgpt.sm { height: 22px; font-size: 10.5px; padding: 0 10px; }
  .logo { width: 15px; height: 15px; border-radius: 50%; border: 2px solid #fff; display: inline-block; box-sizing: border-box; }
  .sm .logo { width: 11px; height: 11px; border-width: 1.5px; }
</style>
