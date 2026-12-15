<template>
  <div class="result scrollbar" ref="resultRef">
    <p class="result-title">搜索 {{ route.params.keywords }}</p>
    <div class="content">
      <div
        v-for="(item, index) in list"
        :class="{ 'playlist-list-item': true, color: Number(index) % 2 }"
        :key="item.id"
        @dblclick="handlePlay(item.id)"
        @contextmenu="e => handleContextMenu(e, item)"
      >
        <div class="index">
          {{ (page - 1) * PAGE_SIZE + Number(index) + 1 }}
        </div>
        <div class="opt">
          <i
            v-if="userStore.hasLike(item.id)"
            @click="updateLike(item, true)"
            class="bi bi-heart-fill"
          ></i>
          <i v-else @click="updateLike(item)" class="bi bi-heart"></i>
          <i @click="download(toRaw(item))" class="bi bi-download"></i>
        </div>
        <div
          class="text-overflow name"
          :title="item.origin_name"
          v-html="item.name"
        />
        <div
          class="text-overflow ar"
          :title="item.artists.map((it:Base) => it.origin_name).join('/')"
        >
          <span
            v-for="artists in item.artists"
            :key="artists.id"
            v-html="artists.name"
          />
        </div>
        <div class="text-overflow al">
          <span v-html="item.album.name" :title="item.album.origin_name" />
        </div>
        <div class="text-overflow dt">{{ formatDuring(item.duration) }}</div>
      </div>
    </div>
    <div v-if="total > 0" class="pagination">
      <NPagination
        :page="page"
        :page-size="PAGE_SIZE"
        :item-count="total"
        :disabled="loading"
        @update:page="handlePageChange"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { h, ref, toRaw } from 'vue';
import { formatDate, formatDuring } from '@/utils/time';
import { useRoute } from 'vue-router';
import { service } from '@/utils/request';
import { useDialog, NPagination } from 'naive-ui';
import { download } from '@/utils/utils';
import { getSongDetail } from '@/api/song';
const route = useRoute();

const PAGE_SIZE = 30;
const list = ref<Search.Song[]>([]);
const page = ref(1);
const total = ref(0);
const loading = ref(false);
const resultRef = ref<HTMLElement>();

let searchRequestId = 0;
async function fetchSearch() {
  const requestId = ++searchRequestId;
  loading.value = true;
  try {
    const res = await service.get<Search.RootObject>('/search', {
      params: {
        keywords: route.params.keywords,
        limit: PAGE_SIZE,
        offset: (page.value - 1) * PAGE_SIZE,
        type: 1,
      },
    });
    if (requestId !== searchRequestId) {
      return;
    }
    if (res) {
      console.log(res.result);
      list.value = res.result.songs;
      total.value = res.result.songCount;
    }
  } finally {
    if (requestId === searchRequestId) {
      loading.value = false;
    }
  }
}
fetchSearch();

function handlePageChange(value: number) {
  page.value = value;
  fetchSearch();
  resultRef.value?.scrollTo({ top: 0, behavior: 'smooth' });
}

import { useUserStore } from '@/store/user';
const userStore = useUserStore();
import { fcmAudioPlayer } from '@/utils/audio';
import { ContextMenu } from '@/utils/contextmenu';

function updateLike(song: Search.Song, isDel = false) {
  userStore.updateLike(song as unknown as Track, isDel);
}

function handleDev() {
  window.alert('功能开发中...');
}

let loadingDetail = false;
async function handlePlay(
  id: number,
  type: ContextMenuOptionType = ContextMenuOptionType.play
) {
  if (loadingDetail) {
    return;
  }
  loadingDetail = true;
  try {
    const track = await getSongDetail(id);
    if (type === ContextMenuOptionType.play) {
      fcmAudioPlayer.insertTrack(track);
    }
    if (type === ContextMenuOptionType.addToNextPlay) {
      fcmAudioPlayer.appendNextTrack(track);
    }

    loadingDetail = false;
  } catch (error) {
    loadingDetail = false;
  }
}

enum ContextMenuOptionType {
  play,
  addToNextPlay,
}
const contextMenuOptionLabel = {
  [ContextMenuOptionType.play]: '播放',
  [ContextMenuOptionType.addToNextPlay]: '下一首播放',
};

function handleContextMenu(e: MouseEvent, track: Search.Song) {
  const instance = ContextMenu.getInstance();
  instance.setItems([
    {
      label: contextMenuOptionLabel[ContextMenuOptionType.play],
      type: ContextMenuOptionType.play,
    },
    {
      label: contextMenuOptionLabel[ContextMenuOptionType.addToNextPlay],
      type: ContextMenuOptionType.addToNextPlay,
    },
  ]);
  instance.show({
    x: e.clientX,
    y: e.clientY,
    onSelect(it) {
      handlePlay(track.id, it.type);
    },
  });
  document.addEventListener(
    'contextmenu',
    () => {
      instance.hide();
    },
    { once: true, capture: true }
  );
}
</script>

<style scoped lang="scss">
.result {
  padding-bottom: variables.$listBottomSpace;
  &-title {
    margin: 0;
    font-size: 16px;
    font-weight: bolder;
  }
  .content {
    overflow: hidden;
    // height: 100px;
  }
  .pagination {
    display: flex;
    justify-content: center;
    padding: 18px 0 6px;
  }
  .playlist-list-item {
    box-sizing: border-box;
    height: 40px;
    line-height: 40px;
    padding: 0 20px;
    display: grid;
    gap: 15px;
    grid-template-columns: 20px 50px auto repeat(2, 120px) 50px;
  }
  .playlist-list {
    &-header {
      color: #888888;
      border-bottom: 1px solid var(--playlist-item-header-border-color);
    }

    &-item {
      &.color {
        background-color: var(--playlist-item-eve-color);
      }

      &:hover {
        background-color: var(--playlist-item-hover-color);
      }
      .index {
        color: var(--playlist-item-index-font-color);
      }

      .opt {
        height: 100%;
        display: grid;
        grid-template-columns: repeat(2, auto);
        place-items: center;
        gap: 4px;
        color: var(--playlist-item-index-font-color);
        .bi {
          cursor: pointer;
        }
      }

      .name {
        color: var(--playlist-item-name-font-color);
      }

      .ar {
        color: var(--playlist-item-ar-font-color);

        span {
          cursor: pointer;

          &::after {
            content: '/';
            margin: 0 4px;
          }

          &:nth-last-of-type(1) {
            &::after {
              content: none;
            }
          }
        }
      }

      .al {
        color: var(--playlist-item-al-font-color);

        span {
          cursor: pointer;
        }
      }

      .dt {
        color: var(--playlist-item-dt-font-color);
      }
    }
  }
}
</style>
