import { test, expect } from '@playwright/test'
import fs from 'fs'

/**
 * 简化版消息 API 调试测试
 */

test('调试 API 对接', async ({ page }) => {
  const logs: string[] = []
  const allRequests: { method: string; url: string; status?: number; body?: string; response?: string }[] = []
  const apiRequests: { method: string; url: string; status?: number; body?: string; response?: string }[] = []

  // 捕获控制台日志
  page.on('console', (msg) => {
    const log = `[${msg.type()}] ${msg.text()}`
    logs.push(log)
    console.log(log)
  })

  // 捕获页面错误
  page.on('pageerror', (err) => {
    const log = `[PageError] ${err.message}`
    logs.push(log)
    console.log(log)
  })

  // 捕获所有请求
  page.on('request', (request) => {
    const reqInfo = {
      method: request.method(),
      url: request.url(),
      body: request.postData() || undefined,
    }
    allRequests.push(reqInfo)
    
    // 只记录 API 请求用于详细分析
    if (request.url().includes('/api/') || request.url().includes('/sessions') || request.url().includes('/messages')) {
      apiRequests.push(reqInfo)
      console.log(`[Request] ${reqInfo.method} ${reqInfo.url}`)
      if (reqInfo.body) console.log(`  Body: ${reqInfo.body}`)
    }
  })

  // 捕获响应
  page.on('response', async (response) => {
    const request = response.request()
    const reqIndex = apiRequests.findIndex(r => r.url === request.url() && r.method === request.method())
    if (reqIndex !== -1) {
      apiRequests[reqIndex].status = response.status()
      try {
        apiRequests[reqIndex].response = await response.text()
      } catch (e) {
        apiRequests[reqIndex].response = '(无法读取)'
      }
      console.log(`[Response] ${response.status()} ${request.url()}`)
      console.log(`  Body: ${apiRequests[reqIndex].response?.substring(0, 500)}`)
    }
  })

  console.log('\n========== 开始调试 ==========')
  
  // 访问页面
  console.log('\n--- 访问页面 ---')
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(3000)

  // 截图 - 初始页面
  await page.screenshot({ path: 'test-results/01-initial-page.png' })
  
  // 检查是否是登录页面
  const loginButton = await page.locator('button:has-text("登录"), button:has-text("Login")').first()
  if (await loginButton.isVisible().catch(() => false)) {
    console.log('检测到登录页面，需要登录')
    // 在测试环境中，可能需要模拟登录或检查是否有测试账号
    // 这里我们尝试直接进入智能对话页面
    await page.goto('/features/session')
    await page.waitForTimeout(2000)
  }

  // 截图
  await page.screenshot({ path: 'test-results/page-load.png' })
  console.log('页面已加载，截图保存到 test-results/page-load.png')

  // 检查所有网络请求
  console.log('\n--- 所有网络请求 ---')
  allRequests.forEach((req, i) => {
    console.log(`[${i + 1}] ${req.method} ${req.url}`)
  })

  // 检查会话列表请求
  console.log('\n--- 检查会话列表请求 ---')
  const sessionsReq = apiRequests.find(r => (r.url.includes('/sessions') || r.url.includes('/api/')) && r.method === 'GET')
  if (sessionsReq) {
    console.log('✓ 找到会话列表请求')
    console.log(`  URL: ${sessionsReq.url}`)
    console.log(`  状态: ${sessionsReq.status}`)
    console.log(`  响应: ${sessionsReq.response?.substring(0, 300)}`)
  } else {
    console.log('✗ 未找到会话列表请求')
    if (apiRequests.length > 0) {
      console.log('  API 请求列表:')
      apiRequests.forEach(r => console.log(`    - ${r.method} ${r.url}`))
    }
  }

  // 尝试点击"智能会话"导航项
  console.log('\n--- 尝试导航到智能会话 ---')
  try {
    // 尝试找到包含"智能"或"会话"的元素
    const navItems = await page.locator('text=/会话|智能|chat/i').all()
    console.log(`找到 ${navItems.length} 个导航元素`)
    
    for (const item of navItems.slice(0, 3)) {
      const text = await item.textContent()
      console.log(`  - "${text}"`)
    }
    
    // 点击第一个匹配的
    if (navItems.length > 0) {
      await navItems[0].click()
      await page.waitForTimeout(2000)
    }
  } catch (e) {
    console.log('导航点击失败:', (e as Error).message)
  }

  // 尝试发送消息
  console.log('\n--- 尝试发送消息 ---')
  
  try {
    // 尝试多种选择器查找输入框
    const selectors = [
      'textarea',
      'input[type="text"]',
      '[placeholder*="输入"]',
      '[placeholder*="消息"]',
      'input',
    ]
    
    let inputFound = false
    for (const selector of selectors) {
      const elements = await page.locator(selector).all()
      console.log(`选择器 "${selector}" 找到 ${elements.length} 个元素`)
      
      for (const element of elements) {
        try {
          const isVisible = await element.isVisible()
          if (isVisible) {
            const placeholder = await element.getAttribute('placeholder')
            const tagName = await element.evaluate(el => el.tagName)
            console.log(`  找到可见输入框: <${tagName}> placeholder="${placeholder}"`)
            
            await element.fill('测试消息')
            await page.waitForTimeout(500)
            await element.press('Enter')
            await page.waitForTimeout(3000)
            inputFound = true
            break
          }
        } catch (e) {
          // 跳过不可用的元素
        }
      }
      if (inputFound) break
    }
    
    if (!inputFound) {
      console.log('未找到可用的输入框')
    } else {
      // 检查发送消息的 API 请求
      const messageReq = apiRequests.find(r => r.url.includes('/messages') && r.method === 'POST')
      if (messageReq) {
        console.log('✓ 找到发送消息请求')
        console.log(`  URL: ${messageReq.url}`)
        console.log(`  状态: ${messageReq.status}`)
        console.log(`  请求体: ${messageReq.body}`)
        console.log(`  响应: ${messageReq.response?.substring(0, 500)}`)
      } else {
        console.log('✗ 未找到发送消息请求')
      }
      
      // 检查流式请求
      const streamingReq = apiRequests.find(r => r.url.includes('/streaming'))
      if (streamingReq) {
        console.log('✓ 找到流式消息请求')
        console.log(`  URL: ${streamingReq.url}`)
        console.log(`  状态: ${streamingReq.status}`)
      }
    }
  } catch (e) {
    console.log('输入框操作失败:', (e as Error).message)
  }

  // 最终截图
  await page.screenshot({ path: 'test-results/final-state.png' })

  // 生成调试报告
  console.log('\n========== 调试报告 ==========')
  console.log('\nAPI 请求汇总:')
  apiRequests.forEach((req, i) => {
    console.log(`\n[${i + 1}] ${req.method} ${req.url}`)
    console.log(`    状态: ${req.status}`)
    if (req.body) console.log(`    请求体: ${req.body}`)
    if (req.response) console.log(`    响应: ${req.response.substring(0, 200)}`)
  })

  console.log('\n控制台日志汇总:')
  logs.forEach((log, i) => console.log(`[${i + 1}] ${log}`))

  console.log('\n========== 报告结束 ==========')
  
  // 保存报告到文件
  fs.mkdirSync('test-results', { recursive: true })
  fs.writeFileSync('test-results/debug-report.json', JSON.stringify({
    timestamp: new Date().toISOString(),
    allRequests: allRequests.slice(0, 50), // 限制数量
    apiRequests,
    consoleLogs: logs,
  }, null, 2))
  console.log('\n详细报告已保存到: test-results/debug-report.json')
})
