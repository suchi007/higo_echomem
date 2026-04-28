import { defineConfig, devices } from '@playwright/test'

/**
 * Playwright 调试配置
 * 用于调试前端消息 API 对接
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:31010',
    trace: 'on',
    video: 'retain-on-failure',
    screenshot: 'on',
    headless: true, // 无头模式运行
    // 捕获控制台日志
    launchOptions: {
      args: ['--enable-logging', '--v=1', '--no-sandbox'],
    },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
