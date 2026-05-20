import { IsString, IsNotEmpty, IsOptional, IsArray, IsNumber, Max, Min, Validate, IsObject } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// 自定义验证器：允许 number 或特定字符串
class IsNumberOrString {
  validate(value: any) {
    return typeof value === 'number' || value === 'before_head' || value === 'after_tail';
  }
  defaultMessage() {
    return '必须是数字或特殊字符串 "before_head" / "after_tail"';
  }
}

export class SendMessageDto {
  @ApiPropertyOptional({ description: '消息内容，提供则发送消息并获取新消息；发送消息时与 beforeSeq 互斥' })
  @IsString()
  @IsOptional()
  content?: string;

  @ApiPropertyOptional({ description: '图片 Base64 数组，发送消息时可选；与 beforeSeq 互斥', type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  images?: string[];

  @ApiPropertyOptional({
    description: '客户端已知的最后消息序号，作为查询的右边界（包含）；与 beforeSeq 互斥，不能同时提供；特殊值 "before_head" 表示查询最早消息',
    example: 59,
  })
  @Validate(IsNumberOrString)
  @IsOptional()
  afterSeq?: number | 'before_head';

  @ApiPropertyOptional({
    description: '向上翻页的左边界（不包含），用于加载更早的消息；与 afterSeq 互斥，不能同时提供；发送消息时不可使用；特殊值 "after_tail" 表示查询最新消息',
    example: 40,
  })
  @Validate(IsNumberOrString)
  @IsOptional()
  beforeSeq?: number | 'after_tail';

  @ApiPropertyOptional({
    description: '返回消息数量限制，默认 20，最大 100',
    example: 20,
    default: 20,
  })
  @IsNumber()
  @IsOptional()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: '客户端环境上下文，仅发送消息时生效，用于模型推理增强，不会写入 usermsg',
    example: {
      timezone: 'Asia/Shanghai',
      localTimeIso: '2026-04-07T10:49:21+08:00',
      utcOffsetMinutes: 480,
      locale: 'zh-CN',
      languages: ['zh-CN', 'en-US'],
    },
  })
  @IsObject()
  @IsOptional()
  clientContext?: {
    timezone?: string;
    localTimeIso?: string;
    utcOffsetMinutes?: number;
    locale?: string;
    languages?: string[];
    location?: {
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
      capturedAtIso?: string;
    };
  };

  @ApiPropertyOptional({
    description: '当前消息的连接对象 ID，用于连接对象工具在本轮消息中的默认对象解析',
    example: '5f631fe0-cdc8-4306-bac5-2aaa85ee1526',
  })
  @IsString()
  @IsOptional()
  currentConnectedObjectId?: string;
}
