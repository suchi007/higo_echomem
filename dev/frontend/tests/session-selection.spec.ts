import { test, expect } from '@playwright/test'

/**
 * 调试会话选中效果问题
 */
test.describe('会话选中效果调试', () => {
  test('调试会话列表和选中效果', async ({ page }) => {
    // 1. 登录
    console.log('=== 开始登录 ===')
    await page.goto('/login')
    await page.fill('input[name="username"]', 'test')
    await page.fill('input[name="password"]', 'test123')
    await page.click('button[type="submit"]')
    
    // 等待跳转到 home
    await page.waitForURL(/\/home/)
    console.log('登录成功，当前URL:', page.url())
    
    // 2. 等待会话列表加载
    console.log('=== 等待会话列表加载 ===')
    await page.waitForTimeout(2000)
    
    // 截图 - 初始状态
    await page.screenshot({ path: 'test-results/01-initial-state.png', fullPage: false })
    
    // 3. 获取所有会话项
    const sessionItems = page.locator('[role="button"]').filter({ hasText: /新会话/ })
    const count = await sessionItems.count()
    console.log(`找到 ${count} 个会话项`)
    
    // 4. 检查每个会话项的 DOM 结构和样式
    for (let i = 0; i < Math.min(count, 3); i++) {
      const item = sessionItems.nth(i)
      const text = await item.textContent()
      console.log(`\n--- 会话项 ${i}: ${text?.substring(0, 30)}... ---`)
      
      // 检查 aria-selected 属性
      const ariaSelected = await item.getAttribute('aria-selected')
      console.log(`aria-selected: ${ariaSelected}`)
      
      // 检查 class 属性
      const classAttr = await item.getAttribute('class')
      console.log(`class: ${classAttr}`)
      
      // 检查背景色样式
      const styles = await item.evaluate((el) => {
        const computed = window.getComputedStyle(el)
        return {
          backgroundColor: computed.backgroundColor,
          background: computed.background,
        }
      })
      console.log('计算样式:', styles)
    }
    
    // 5. 点击第一个会话
    if (count > 0) {
      console.log('\n=== 点击第一个会话 ===')
      const firstItem = sessionItems.nth(0)
      await firstItem.click()
      await page.waitForTimeout(1000)
      
      console.log('点击后的URL:', page.url())
      
      // 截图 - 点击后
      await page.screenshot({ path: 'test-results/02-after-click.png', fullPage: false })
      
      // 再次检查选中状态
      const ariaSelected = await firstItem.getAttribute('aria-selected')
      console.log('点击后 aria-selected:', ariaSelected)
      
      // 检查选中样式
      const styles = await firstItem.evaluate((el) => {
        const computed = window.getComputedStyle(el)
        return {
          backgroundColor: computed.backgroundColor,
          background: computed.background,
        }
      })
      console.log('点击后计算样式:', styles)
    }
    
    // 6. 获取 React 组件状态（通过 window 对象暴露的调试信息）
    console.log('\n=== 检查页面状态 ===')
    const locationHref = await page.evaluate(() => window.location.href)
    console.log('window.location.href:', locationHref)
    
    // 7. 检查 DOM 中是否有 selected 相关的 class
    const selectedElements = await page.locator('.Mui-selected').count()
    console.log(`\nDOM 中 .Mui-selected 元素数量: ${selectedElements}`)
    
    if (selectedElements > 0) {
      const selectedEl = page.locator('.Mui-selected').first()
      const text = await selectedEl.textContent()
      console.log('第一个 .Mui-selected 元素内容:', text?.substring(0, 50))
    }
  })
})
