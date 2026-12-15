<script setup lang="ts">
import {
  NMessageProvider,
  NConfigProvider,
  GlobalThemeOverrides,
  NDialogProvider,
  darkTheme,
  lightTheme,
} from 'naive-ui';
import { ref, computed, provide, readonly } from 'vue';
import MainPage from './Main.vue';
import { themeKey, toggleThemeKey, themes } from '@/utils/themeKey';
import { darkMode } from '@/utils/darkMode';
const themeOverrides: GlobalThemeOverrides = {
  Slider: {
    handleSize: '12px',
  },
  Popover: {
    color: 'var(--bg-color)',
    textColor: 'var(--font-color)',
  },
  Dialog: {
    closeMargin: '5px',
    padding: '10px',
    color: 'var(--bg-color)',
    textColor: 'var(--font-color)',
    borderRadius: '9px',
  },

  Radio: {
    textColor: 'var(--font-color)',
  },
  Checkbox: {
    textColor: 'var(--font-color)',
  },
  Pagination: {
    itemTextColorActive: '#ec4141',
    itemTextColorHover: '#ec4141',
    itemTextColorPressed: '#ec4141',
    itemBorderActive: '1px solid #ec4141',
  },
};

//#region theme
// let isDark = ref(false);

// window.electron.ipcRenderer.invoke<boolean>('APP:IS_DARK').then(val => {
//   isDark.value = val;
// });

// async function toggleTheme(e: MouseEvent) {
//   diffusionAnimation(e, async () => {
//     isDark.value = await window.electron.ipcRenderer.invoke<boolean>(
//       'APP:DARK_MODE_TOGGLE'
//     );
//   });
// }

const { value: isDark } = darkMode;
// const theme = computed(() => {
//   return isDark.value ? themes.dark : themes.light;
// });
// provide(toggleThemeKey, toggleTheme);
// provide(themeKey, readonly(theme));

const naiveUITheme = computed(() => {
  if (isDark.value) {
    return darkTheme;
  }
  return lightTheme;
});
//#endregion
</script>

<template>
  <NConfigProvider
    tag="main"
    class="container"
    :theme="naiveUITheme"
    :theme-overrides="themeOverrides"
  >
    <NMessageProvider placement="bottom-right">
      <NDialogProvider>
        <MainPage />
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
