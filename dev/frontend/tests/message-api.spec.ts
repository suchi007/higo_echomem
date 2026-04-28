import { test, expect } from '@playwright/test'
import fs from 'fs'

/**
 * 消息 API 调试测试
 * 专门调试获取和发送消息功能
 */

test('调试消息 API', async ({ page }) => {
  const logs: string[] = []
  const apiRequests: { method: string; url: string; status?: number; body?: string; response?: string; time: string }[] = []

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
    if (request.url().includes('/v1/') || request.url().includes('/sessions') || request.url().includes('/messages')) {
      const reqInfo = {
        method: request.method(),
        url: request.url(),
        body: request.postData() || undefined,
        time: new Date().toISOString(),
      }
      apiRequests.push(reqInfo)
      console.log(`\n[Request] ${reqInfo.method} ${reqInfo.url}`)
      if (reqInfo.body) console.log(`  Body: ${reqInfo.body}`)
    }
  })

  // 捕获响应
  page.on('response', async (response) => {
    const request = response.request()
    if (request.url().includes('/v1/') || request.url().includes('/sessions') || request.url().includes('/messages')) {
      const reqIndex = apiRequests.findIndex(r => r.url === request.url() && r.method === request.method())
      if (reqIndex !== -1) {
        apiRequests[reqIndex].status = response.status()
        try {
          const text = await response.text()
          apiRequests[reqIndex].response = text
          console.log(`[Response] ${response.status()} ${request.url()}`)
          console.log(`  Body: ${text.substring(0, 1000)}`)
        } catch (e) {
          apiRequests[reqIndex].response = '(无法读取)'
          console.log(`[Response] ${response.status()} ${request.url()} (无法读取响应体)`)
        }
      }
    }
  })

  console.log('\n========== 消息 API 调试开始 ==========')

  // 1. 访问注册页面并注册新账号
  console.log('\n--- 步骤1: 注册新账号 ---')
  await page.goto('/register')
  await page.waitForSelector('input', { timeout: 5000 })

  // 生成随机用户名
  const testUser = `test${Date.now()}`
  const testPass = 'password123'

  // 填写注册表单
  await page.fill('input[type="text"]', testUser)
  await page.fill('input[type="email"]', `${testUser}@test.com`)
  await page.fill('input[type="password"]', testPass)
  await page.locator('input[type="password"]').nth(1).fill(testPass)

  // 点击注册按钮
  await page.click('button[type="submit"]')

  // 等待注册/登录完成（跳转到首页）
  await page.waitForTimeout(3000)

  // 截图 - 登录后
  await page.screenshot({ path: 'test-results/01-after-login.png' })
  console.log('注册并登录完成')

  // 2. 检查是否进入首页并获取会话列表
  console.log('\n--- 步骤2: 检查会话列表请求 ---')
  await page.waitForTimeout(2000)

  const sessionsReq = apiRequests.find(r => r.url.includes('/sessions') && r.method === 'GET')
  if (sessionsReq) {
    console.log('✓ 找到会话列表请求')
    console.log(`  URL: ${sessionsReq.url}`)
    console.log(`  状态: ${sessionsReq.status}`)
    try {
      const resp = JSON.parse(sessionsReq.response || '{}')
      console.log(`  响应数据:`, JSON.stringify(resp, null, 2).substring(0, 500))
    } catch {
      console.log(`  响应: ${sessionsReq.response?.substring(0, 300)}`)
    }
  } else {
    console.log('✗ 未找到会话列表请求')
  }

  // 3. 点击创建新会话（或选择已有会话）
  console.log('\n--- 步骤3: 创建/选择会话 ---')
  try {
    // 尝试点击"新建会话"按钮
    const newSessionBtn = await page.locator('button:has-text("新建"), button:has-text("+")').first()
    if (await newSessionBtn.isVisible().catch(() => false)) {
      await newSessionBtn.click()
      console.log('点击了新建会话按钮')
      await page.waitForTimeout(2000)
    }
  } catch (e) {
    console.log('新建会话按钮点击失败:', (e as Error).message)
  }

  // 检查创建会话的请求
  const createSessionReq = apiRequests.find(r => r.url.includes('/sessions') && r.method === 'POST')
  if (createSessionReq) {
    console.log('✓ 找到创建会话请求')
    console.log(`  URL: ${createSessionReq.url}`)
    console.log(`  状态: ${createSessionReq.status}`)
    console.log(`  请求体: ${createSessionReq.body}`)
    console.log(`  响应: ${createSessionReq.response?.substring(0, 300)}`)
  }

  // 4. 发送消息
  console.log('\n--- 步骤4: 发送消息 ---')

  // 截图 - 发送消息前
  await page.screenshot({ path: 'test-results/02-before-send.png' })

  try {
    // 找到消息输入框
    const input = await page.locator('textarea[placeholder*="输入"], input[placeholder*="输入"]').first()
    await input.waitFor({ state: 'visible', timeout: 5000 })

    console.log('找到输入框')

    // 输入消息
    await input.fill('你好，这是一条测试消息')
    console.log('已输入消息')

    // 按回车发送
    await input.press('Enter')
    console.log('已发送消息')

    // 等待响应
    await page.waitForTimeout(5000)

    // 截图 - 发送消息后
    await page.screenshot({ path: 'test-results/03-after-send.png' })

  } catch (e) {
    console.log('发送消息失败:', (e as Error).message)
  }

  // 5. 检查消息相关请求
  console.log('\n--- 步骤5: 检查消息 API 请求 ---')

  // 查找发送消息请求
  const sendMessageReq = apiRequests.find(r => r.url.includes('/messages') && r.method === 'POST')
  if (sendMessageReq) {
    console.log('✓ 找到发送消息请求')
    console.log(`  URL: ${sendMessageReq.url}`)
    console.log(`  状态: ${sendMessageReq.status}`)
    console.log(`  请求体: ${sendMessageReq.body}`)
    console.log(`  响应: ${sendMessageReq.response?.substring(0, 1000)}`)
  } else {
    console.log('✗ 未找到发送消息请求')
  }

  // 查找流式消息请求
  const streamingReq = apiRequests.find(r => r.url.includes('/streaming'))
  if (streamingReq) {
    console.log('✓ 找到流式消息请求')
    console.log(`  URL: ${streamingReq.url}`)
    console.log(`  状态: ${streamingReq.status}`)
  } else {
    console.log('✗ 未找到流式消息请求')
  }

  // 6. 检查获取历史消息请求
  console.log('\n--- 步骤6: 检查获取历史消息 ---')
  const historyReqs = apiRequests.filter(r => r.url.includes('/messages') && r.method === 'POST' && r.body?.includes('lastSeenSeq'))
  console.log(`找到 ${historyReqs.length} 个历史消息请求`)
  historyReqs.forEach((req, i) => {
    console.log(`\n[${i + 1}] ${req.url}`)
    console.log(`  状态: ${req.status}`)
    console.log(`  请求体: ${req.body}`)
    console.log(`  响应: ${req.response?.substring(0, 500)}`)
  })

  // 生成详细报告
  console.log('\n========== 调试报告 ==========')

  console.log('\n所有 API 请求:')
  apiRequests.forEach((req, i) => {
    console.log(`\n[${i + 1}] ${req.method} ${req.url}`)
    console.log(`    时间: ${req.time}`)
    console.log(`    状态: ${req.status}`)
    if (req.body) console.log(`    请求体: ${req.body}`)
    if (req.response) {
      const truncated = req.response.substring(0, 200)
      console.log(`    响应: ${truncated}${req.response.length > 200 ? '...' : ''}`)
    }
  })

  console.log('\n控制台日志:')
  logs.forEach((log, i) => console.log(`[${i + 1}] ${log}`))

  // 保存报告
  fs.mkdirSync('test-results', { recursive: true })
  fs.writeFileSync('test-results/message-api-debug.json', JSON.stringify({
    timestamp: new Date().toISOString(),
    apiRequests,
    consoleLogs: logs,
  }, null, 2))

  console.log('\n✓ 详细报告已保存到: test-results/message-api-debug.json')
})
