<script setup>
import { useToast } from '@/core/composables/useToast'
const { state } = useToast()
</script>

<template>
  <router-view v-slot="{ Component }">
    <component :is="Component" />
  </router-view>
  <div class="toast" :class="{ show: state.show }" role="status">{{ state.msg }}</div>
</template>
