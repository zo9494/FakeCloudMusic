import { ref, watch } from 'vue';

const FPS_VISIBLE_STORAGE_KEY = 'lyric_fps_visible';

/** 是否在歌词渲染器中显示 FPS，设置持久化到 localStorage */
export const showLyricFps = ref(
  localStorage.getItem(FPS_VISIBLE_STORAGE_KEY) === 'true'
);

watch(showLyricFps, visible => {
  localStorage.setItem(FPS_VISIBLE_STORAGE_KEY, String(visible));
});
