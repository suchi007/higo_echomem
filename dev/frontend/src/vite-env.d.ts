/// <reference types="vite/client" />

interface ImportMetaEnv {
	readonly VITE_APP_VERSION?: string
	readonly VITE_SESSION_MEMORY_ENGINE_SETTINGS_ENABLED?: string
}

interface ImportMeta {
	readonly env: ImportMetaEnv
}
