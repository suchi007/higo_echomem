import { registerAs } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { InitialSchema1700000000000 } from '../database/migrations/1700000000000-InitialSchema';
import { AddSectionType1710000000000 } from '../database/migrations/1710000000000-AddSectionType';
import { AddSectionError1710100000000 } from '../database/migrations/1710100000000-AddSectionError';
import { AddSectionToolExecutionState1740000000000 } from '../database/migrations/1740000000000-AddSectionToolExecutionState';
import { AddToolCallIdColumn1741800000000 } from '../database/migrations/1741800000000-AddToolCallIdColumn';
import { AddSSHEnvironment1742100000000 } from '../database/migrations/1742100000000-AddSSHEnvironment';
import { RemoveSshEnvStatus1742200000000 } from '../database/migrations/1742200000000-RemoveSshEnvStatus';
import { AddSshEnvironmentOwner1742300000000 } from '../database/migrations/1742300000000-AddSshEnvironmentOwner';
import { AddSshProvisionFields1742500000000 } from '../database/migrations/1742500000000-AddSshProvisionFields';
import { AddRefreshTokens1743400000000 } from '../database/migrations/1743400000000-AddRefreshTokens';
import { AddInviteCodes1745000000000 } from '../database/migrations/1745000000000-AddInviteCodes';
import { ReviseAccessMappingsDomainModel1745100000000 } from '../database/migrations/1745100000000-ReviseAccessMappingsDomainModel';
import { AddMessageFocus1745200000000 } from '../database/migrations/1745200000000-AddMessageFocus';
import { AddSshCapabilityAuthBinding1745500000000 } from '../database/migrations/1745500000000-AddSshCapabilityAuthBinding';
import { AddSshReconnectLifecycleFields1745600000000 } from '../database/migrations/1745600000000-AddSshReconnectLifecycleFields';
import { AddSshEnvironmentLastActiveAt1745700000000 } from '../database/migrations/1745700000000-AddSshEnvironmentLastActiveAt';
import { AddSessionMemoryEngines1746100000000 } from '../database/migrations/1746100000000-AddSessionMemoryEngines';

const dbType = process.env.DB_TYPE || 'sqlite';
const sqliteDatabase = process.env.DB_DATABASE;

if (dbType === 'sqlite' && !sqliteDatabase) {
  throw new Error('DB_DATABASE is required when DB_TYPE=sqlite');
}

// NestJS 配置
const databaseConfig = registerAs('database', () => {
  const dbType = process.env.DB_TYPE || 'sqlite';
  
  if (dbType === 'sqlite') {
    return {
      type: 'sqlite',
      database: sqliteDatabase,
      synchronize: process.env.DB_SYNCHRONIZE === 'true',
      logging: true,
      entities: ['src/**/*.entity.ts'],
      migrations: [InitialSchema1700000000000, AddSectionType1710000000000, AddSectionError1710100000000, AddSectionToolExecutionState1740000000000, AddToolCallIdColumn1741800000000, AddSSHEnvironment1742100000000, RemoveSshEnvStatus1742200000000, AddSshEnvironmentOwner1742300000000, AddSshProvisionFields1742500000000, AddRefreshTokens1743400000000, AddInviteCodes1745000000000, ReviseAccessMappingsDomainModel1745100000000, AddMessageFocus1745200000000, AddSshCapabilityAuthBinding1745500000000, AddSshReconnectLifecycleFields1745600000000, AddSshEnvironmentLastActiveAt1745700000000, AddSessionMemoryEngines1746100000000],
    };
  }
  
  return {
    type: 'mysql',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    username: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'higo_office',
    synchronize: false,
    logging: true,
    entities: ['src/**/*.entity.ts'],
    migrations: [InitialSchema1700000000000, AddSectionType1710000000000, AddSectionError1710100000000, AddToolCallIdColumn1741800000000, AddSSHEnvironment1742100000000, RemoveSshEnvStatus1742200000000, AddSshEnvironmentOwner1742300000000, AddSshProvisionFields1742500000000, AddRefreshTokens1743400000000, AddInviteCodes1745000000000, ReviseAccessMappingsDomainModel1745100000000, AddMessageFocus1745200000000, AddSshCapabilityAuthBinding1745500000000, AddSshReconnectLifecycleFields1745600000000, AddSshEnvironmentLastActiveAt1745700000000, AddSessionMemoryEngines1746100000000],
  };
});

// TypeORM CLI 需要的 DataSource 导出
const dataSourceConfig: any = dbType === 'sqlite' ? {
  type: 'sqlite',
  database: sqliteDatabase,
  synchronize: false,
  logging: true,
  entities: ['src/**/*.entity.ts'],
  migrations: [InitialSchema1700000000000, AddSectionType1710000000000, AddSectionError1710100000000, AddSectionToolExecutionState1740000000000, AddToolCallIdColumn1741800000000, AddSSHEnvironment1742100000000, RemoveSshEnvStatus1742200000000, AddSshEnvironmentOwner1742300000000, AddSshProvisionFields1742500000000, AddRefreshTokens1743400000000, AddInviteCodes1745000000000, ReviseAccessMappingsDomainModel1745100000000, AddMessageFocus1745200000000, AddSshCapabilityAuthBinding1745500000000, AddSshReconnectLifecycleFields1745600000000, AddSshEnvironmentLastActiveAt1745700000000, AddSessionMemoryEngines1746100000000],
} : {
  type: 'mysql',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '3306', 10),
  username: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'higo_office',
  synchronize: false,
  logging: true,
  entities: ['src/**/*.entity.ts'],
  migrations: [InitialSchema1700000000000, AddSectionType1710000000000, AddSectionError1710100000000, AddSectionToolExecutionState1740000000000, AddToolCallIdColumn1741800000000, AddSSHEnvironment1742100000000, RemoveSshEnvStatus1742200000000, AddSshEnvironmentOwner1742300000000, AddSshProvisionFields1742500000000, AddRefreshTokens1743400000000, AddInviteCodes1745000000000, ReviseAccessMappingsDomainModel1745100000000, AddMessageFocus1745200000000, AddSshCapabilityAuthBinding1745500000000, AddSshReconnectLifecycleFields1745600000000, AddSshEnvironmentLastActiveAt1745700000000, AddSessionMemoryEngines1746100000000],
};

export const AppDataSource = new DataSource(dataSourceConfig);

export default databaseConfig;
