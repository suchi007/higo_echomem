# 模型使用的工具

## 基础工具

ssh命令执行，ssh文件上传下载/列表，ssh健康检查，ssh重连

## 高级工具

### Sub-task

session中可以由模型创建一些隔离上下文的临时模型任务，作为一个同步等待的工具

### Sub-agent

session中可以由模型常见一些隔离上下文的临时模型任务，作为一个异步执行的任务，过程中以及完成时会主动向session的主上下文发送通知或完成消息，主上下文也可以通过工具查询Sub-Agent执行的内容

# 关于界面如何与sbu agent/sub task机制配合
session消息查看时，应该可以选择看哪些上下文，比如主上下文，某个sub-task或者sub-agent的上下文等，消息事件的设计，需要考虑兼容区分不同上下文，比如设置一个context-path字段，"/"代表主上下文，"/sub-agent1"代表sub-agent1的上下文，"/sub-agent1/sub-sub-agent1"，代表某个孙子agent的上下文