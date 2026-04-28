import { ToolDefinition, ToolExecutor, ToolExecutorResult } from '../tool.types';

/**
 * 获取当前时间工具定义
 */
export const getCurrentTimeDefinition: ToolDefinition = {
  type: 'function',
  function: {
    name: 'get_current_time',
    description: '获取当前日期和时间，支持指定时区。如果不指定时区，返回系统本地时间。',
    parameters: {
      type: 'object',
      properties: {
        timezone: {
          type: 'string',
          description: '时区名称，如 "Asia/Shanghai", "America/New_York", "UTC"。支持 IANA 时区格式。',
        },
        format: {
          type: 'string',
          description: '时间格式，可选值："iso" (ISO 8601格式), "locale" (本地格式), "timestamp" (Unix时间戳秒数)。默认为 "iso"。',
          enum: ['iso', 'locale', 'timestamp'],
        },
      },
      required: [],
    },
    group: 'default',
  },
};

/**
 * 获取当前时间工具执行器
 * ★ 新的执行器模式：返回 { result, controller }
 */
export const getCurrentTimeExecutor: ToolExecutor = (args): ToolExecutorResult => {
  const { timezone, format = 'iso' } = args;

  // ★ 创建执行 Promise
  const resultPromise = (async (): Promise<any> => {
    const now = new Date();

    // 如果指定了时区，使用 Intl.DateTimeFormat 进行时区转换
    let result: string | number;

    if (format === 'timestamp') {
      result = Math.floor(now.getTime() / 1000);
    } else if (format === 'locale') {
      if (timezone) {
        result = now.toLocaleString('zh-CN', { timeZone: timezone });
      } else {
        result = now.toLocaleString('zh-CN');
      }
    } else {
      // iso format
      if (timezone) {
        // 获取指定时区的偏移并格式化
        const options: Intl.DateTimeFormatOptions = {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        };
        const formatter = new Intl.DateTimeFormat('en-US', options);
        const parts = formatter.formatToParts(now);
        const getPart = (type: string) => parts.find(p => p.type === type)?.value;
        result = `${getPart('year')}-${getPart('month')}-${getPart('day')}T${getPart('hour')}:${getPart('minute')}:${getPart('second')}`;
      } else {
        result = now.toISOString();
      }
    }

    return {
      time: result,
      timezone: timezone || 'system local',
      format,
      unix_timestamp: Math.floor(now.getTime() / 1000),
    };
  })();

  // ★ 返回执行结果和控制器（非交互式工具）
  return {
    result: resultPromise,
    controller: {
      sendDynamicInput: (): void => {
        throw new Error('get_current_time does not support interactive input');
      },
      abort: (): void => {
        // 此工具执行很快，abort 基本用不到
      },
    },
  };
};
