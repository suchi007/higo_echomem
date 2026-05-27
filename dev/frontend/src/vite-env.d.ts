/// <reference types="vite/client" />

interface ImportMetaEnv {
	readonly VITE_APP_VERSION?: string
	readonly VITE_DEVELOPE_MODE?: string
}

interface ImportMeta {
	readonly env: ImportMetaEnv
}
