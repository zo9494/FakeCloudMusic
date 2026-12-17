<template>
  <div class="lyrics">
    <canvas ref="canvasRef"></canvas>
  </div>
</template>

<script setup lang="ts">
import { LyricRenderer } from '@/utils/LyricRenderer/LyricRenderer';
import { fcmAudioPlayer } from '@/utils/audio';
import { LyricLine } from '@/utils/parseLyric';
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';

const props = defineProps<{
  lyrics: LyricLine[];
  isShow: boolean;
}>();

let lyricPlayer: LyricRenderer | null = null;
const canvasRef = ref<HTMLCanvasElement>();

const readPlayerTime = () => fcmAudioPlayer.currentTime * 1000;

function syncTimeSource() {
  if (!lyricPlayer) return;
  if (props.isShow && fcmAudioPlayer.playing) {
    lyricPlayer.setTimeSource(readPlayerTime);
  } else {
    lyricPlayer.setTimeSource(null);
  }
}

function initLyricPlayer() {
  if (!lyricPlayer && canvasRef.value) {
    lyricPlayer = new LyricRenderer({
      canvas: canvasRef.value,
    });
    lyricPlayer.setActive(props.isShow);
    lyricPlayer.setLyric(props.lyrics);
    syncTimeSource();
  }
}

onMounted(() => {
  initLyricPlayer();
});

watch(
  () => props.lyrics,
  lyrics => {
    if (lyricPlayer) {
      lyricPlayer.setLyric(lyrics);
    } else {
      initLyricPlayer();
    }
  }
);

watch(
  () => props.isShow,
  isShow => {
    if (isShow) {
      lyricPlayer?.setActive(true);
      nextTick(() => {
        lyricPlayer?.onResize();
        syncTimeSource();
      });
    } else {
      syncTimeSource();
      lyricPlayer?.setActive(false);
    }
  },
  {
    immediate: true,
  }
);

const handlePlay = () => syncTimeSource();
const handlePause = () => syncTimeSource();
fcmAudioPlayer.on('play', handlePlay);
fcmAudioPlayer.on('pause', handlePause);

onBeforeUnmount(() => {
  fcmAudioPlayer.off('play', handlePlay);
  fcmAudioPlayer.off('pause', handlePause);
  lyricPlayer?.setTimeSource(null);
  lyricPlayer?.destroy();
  lyricPlayer = null;
});
</script>

<style lang="scss">
.lyrics {
  height: 100%;
  width: 100%;
  position: relative;
  overflow: hidden;

  #lyrics-canvas {
    width: 100%;
    height: 100%;
  }
}
</style>
