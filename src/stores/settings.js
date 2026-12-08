import { defineStore, acceptHMRUpdate } from 'pinia'
import { LocalStorage } from 'quasar'
import { secureStore } from '../secureStore'
import {
  DEFAULT_BASEMAPS,
  DEFAULT_BASEMAP,
  LABELS_DEFAULT,
  LABELS_SOURCES,
} from '../sim/mapTiles'

// Routing prefs. Provider/profile are plain (non-secret) and live in
// LocalStorage; API keys are secrets and live in secureStore (encrypted vault
// on desktop, namespaced LocalStorage on web).
const PREFS_KEY = 'trackbox-routing'
const KEYS_SECRET = 'router-apiKeys'

// Former CARTO layers ('map' = oldest theme-aware value) that may still be saved.
const REMOVED_BASEMAPS = ['map', 'carto-light', 'carto-dark']

function safeParse(raw) {
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export const useSettingsStore = defineStore('settings', {
  state: () => ({
    routerProvider: 'osrm',
    routerProfile: '',
    mapStyle: DEFAULT_BASEMAP, // active basemap value (see mapTiles BASEMAPS) or 'custom'
    enabledBasemaps: [...DEFAULT_BASEMAPS], // which built-ins show in the switcher
    customTileUrl: '', // user tile template; enables the 'custom' basemap when set
    showLabels: false, // overlay street/place labels on satellite basemaps
    labelsSource: LABELS_DEFAULT, // which label provider (see LABELS_SOURCES)
    apiKeys: {}, // loaded from secureStore
    loaded: false,
    wantSettings: null, // section to open in Settings ('mapLayers') or true; null = closed
  }),

  getters: {
    keyFor: (s) => (provider) => s.apiKeys[provider] || '',
  },

  actions: {
    load() {
      if (this.loaded) return
      const p = LocalStorage.getItem(PREFS_KEY) || {}
      this.routerProvider = p.provider || 'osrm'
      this.routerProfile = p.profile || ''
      // CARTO tiles now require an API key: move saved CARTO layers to the default.
      const migrate = (v) => (REMOVED_BASEMAPS.includes(v) ? DEFAULT_BASEMAP : v)
      this.mapStyle = migrate(p.mapStyle) || DEFAULT_BASEMAP
      const enabled = Array.isArray(p.enabledBasemaps) ? p.enabledBasemaps : DEFAULT_BASEMAPS
      this.enabledBasemaps = [...new Set(enabled.map(migrate))]
      this.customTileUrl = p.customTileUrl || ''
      this.showLabels = !!p.showLabels
      this.labelsSource = LABELS_SOURCES[p.labelsSource] ? p.labelsSource : LABELS_DEFAULT
      this.loaded = true
      this.loadKeys()
    },

    /* Load API keys from the secure store; migrate any legacy plaintext keys. */
    async loadKeys() {
      if (secureStore.needsUnlock) return // wait until the vault is unlocked
      const legacy = LocalStorage.getItem(PREFS_KEY) || {}
      const legacyKeys = legacy.apiKeys || (legacy.orsKey ? { ors: legacy.orsKey } : null)
      if (legacyKeys && Object.keys(legacyKeys).length) {
        const existing = await secureStore.get(KEYS_SECRET)
        if (!existing) await secureStore.set(KEYS_SECRET, JSON.stringify(legacyKeys))
        // strip secrets out of plaintext storage
        this.persistPrefs()
      }
      const raw = await secureStore.get(KEYS_SECRET)
      this.apiKeys = safeParse(raw)
    },

    persistPrefs() {
      LocalStorage.set(PREFS_KEY, {
        provider: this.routerProvider,
        profile: this.routerProfile,
        mapStyle: this.mapStyle,
        enabledBasemaps: this.enabledBasemaps,
        customTileUrl: this.customTileUrl,
        showLabels: this.showLabels,
        labelsSource: this.labelsSource,
      })
    },

    setShowLabels(on) {
      this.showLabels = on
      this.persistPrefs()
    },

    setLabelsSource(src) {
      this.labelsSource = src
      this.persistPrefs()
    },

    setMapStyle(style) {
      this.mapStyle = style
      this.persistPrefs()
    },

    /* Ask MainLayout to open the Settings dialog, optionally expanding a section
       (e.g. 'mapLayers'). MainLayout watches this flag. */
    openSettings(section) {
      this.wantSettings = section || true
    },

    /* Show/hide a built-in basemap in the switcher; disabling the active one
       falls back to the first still-enabled layer. */
    setBasemapEnabled(value, on) {
      const set = new Set(this.enabledBasemaps)
      on ? set.add(value) : set.delete(value)
      this.enabledBasemaps = [...set]
      if (!on && this.mapStyle === value) this.mapStyle = this.enabledBasemaps[0] || DEFAULT_BASEMAP
      this.persistPrefs()
    },

    /* Set/clear the custom tile URL; clearing falls back off the custom basemap. */
    setCustomTileUrl(url) {
      this.customTileUrl = (url || '').trim()
      if (!this.customTileUrl && this.mapStyle === 'custom') this.mapStyle = this.enabledBasemaps[0] || DEFAULT_BASEMAP
      this.persistPrefs()
    },

    async setKey(provider, key) {
      this.apiKeys = { ...this.apiKeys, [provider]: key }
      await secureStore.set(KEYS_SECRET, JSON.stringify(this.apiKeys))
    },

    setRouterDefaults(provider, profile) {
      this.routerProvider = provider
      this.routerProfile = profile
      this.persistPrefs()
    },
  },
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useSettingsStore, import.meta.hot))
}
