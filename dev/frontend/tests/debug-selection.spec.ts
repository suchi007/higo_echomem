import { test, expect } from '@playwright/test'

test('调试会话选中效果', async ({ page }) => {
  // 捕获控制台日志
  const logs: string[] = []
  page.on('console', msg => {
    const text = msg.text()
    if (text.includes('[HomePage]') || text.includes('[LeftSidebar]')) {
      logs.push(text)
      console.log('浏览器控制台:', text)
    }
  })

  // 1. 登录
  await page.goto('/login')
  await page.fill('input[name="username"]', 'test')
  await page.fill('input[name="password"]', 'test123')
  await page.click('button[type="submit"]')
  await page.waitForURL(/\/home/, { timeout: 10000 })
  
  console.log('登录后 URL:', page.url())
  
  // 2. 等待加载
  await page.waitForTimeout(2000)
  
  // 3. 截图 - 初始状态
  await page.screenshot({ path: 'test-results/debug-01-initial.png' })
  
  // 4. 查找并点击第一个会话
  const sessionButtons = page.locator('.MuiListItemButton-root').filter({ hasText: /新会话/ })
  const count = await sessionButtons.count()
  console.log(`找到 ${count} 个会话按钮`)
  
  if (count > 0) {
    // 点击第一个
    await sessionButtons.first().click()
    await page.waitForTimeout(1500)
    
    console.log('点击后 URL:', page.url())
    
    // 5. 检查 DOM 中是否有 .Mui-selected 元素
    const selectedCount = await page.locator('.Mui-selected').count()
    console.log(`.Mui-selected 元素数量: ${selectedCount}`)
    
    // 6. 获取选中元素的样式
    if (selectedCount > 0) {
      const selectedEl = page.locator('.Mui-selected').first()
      const bgColor = await selectedEl.evaluate(el => {
        return window.getComputedStyle(el).backgroundColor
      })
      console.log('选中元素背景色:', bgColor)
    }
    
    // 7. 截图 - 点击后
    await page.screenshot({ path: 'test-results/debug-02-after-click.png' })
  }
  
  // 8. 输出所有捕获的日志
  console.log('\n=== 捕获的所有日志 ===')
  logs.forEach(log => console.log(log))
})
