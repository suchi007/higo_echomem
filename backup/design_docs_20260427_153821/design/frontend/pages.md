# 页面组织

## 页面结构

```
|--欢迎页面
|--登录页面
|--注册页面
|--主页面
    |--左侧边栏
    |   |--logo标题
    |   |--新会话按钮
    |   |--沙箱管理
    |   |--Skill管理
    |   |--会话清单
    |--内容栏
    |   |--标题栏
    |   |   |--左边栏收拢切换按钮
    |   |   |--标题文本
    |   |   |--右边栏收拢切换按钮
    |   |--功能页
    |       |--会话页面
    |       |--沙箱页面
    |       |--Skill页面
    |--右侧边栏
        |--tab菜单
        |  |--用户按钮
        |  |--会话文件按钮
        |  |--会话终端按钮
        |  |--会话访问映射按钮
        |--功能panel
           |--用户信息panel
           |--会话文件panel
           |--会话终端panel
           |--会话访问映射panel
```

## 页面导航

```mermaid
flowchart TB
    subgraph Auth["认证模块"]
        Welcome["欢迎页<br/>(Welcome)"]
        Login["登录页<br/>(Login)"]
        Register["注册页<br/>(Register)"]
    end

    subgraph Main["主页模块"]
        Home["主页<br/>(Home)"]
        
        subgraph Features["功能切换"]
            Session["Session会话<br/>(对话管理)"]
            Sandbox["沙箱管理<br/>(环境管理)"]
            Skill["Skill管理<br/>(技能配置)"]
        end
    end

    Welcome --> Login
    Welcome --> Register
    Login --> Home
    Register --> Home
    
    Home --> Session
    Home --> Sandbox
    Home --> Skill


```
