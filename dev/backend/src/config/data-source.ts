import { DataSource } from 'typeorm';
import { InitialSchema1700000000000 } from '../database/migrations/1700000000000-InitialSchema';
import { AddSectionType1710000000000 } from '../database/migrations/1710000000000-AddSectionType';
import { AddSectionError1710100000000 } from '../database/migrations/1710100000000-AddSectionError';
import { AddSectionToolExecutionState1740000000000 } from '../database/migrations/1740000000000-AddSectionToolExecutionState';
import { AddMessageStopReason1742000000000 } from '../database/migrations/1742000000000-AddMessageStopReason';
import { AddToolCallIdColumn1741800000000 } from '../database/migrations/1741800000000-AddToolCallIdColumn';
import { AddSSHEnvironment1742100000000 } from '../database/migrations/1742100000000-AddSSHEnvironment';
import { RemoveSshEnvStatus1742200000000 } from '../database/migrations/1742200000000-RemoveSshEnvStatus';
import { AddSshEnvironmentOwner1742300000000 } from '../database/migrations/1742300000000-AddSshEnvironmentOwner';
import { AddSshProvisionFields1742500000000 } from '../database/migrations/1742500000000-AddSshProvisionFields';
import { AddSectionArgsReady1742600000000 } from '../database/migrations/1742600000000-AddSectionArgsReady';
import { AddSectionViewState1742700000000 } from '../database/migrations/1742700000000-AddSectionViewState';
import { AddMessageTarget1742800000000 } from '../database/migrations/1742800000000-AddMessageTarget';
import { AddSectionMemoryFields1742900000000 } from '../database/migrations/1742900000000-AddSectionMemoryFields';
import { AddSectionMemoryRevisionSource1743000000000 } from '../database/migrations/1743000000000-AddSectionMemoryRevisionSource';
import { AddMessageIdAndSectionMessageId1743100000000 } from '../database/migrations/1743100000000-AddMessageIdAndSectionMessageId';
import { ContextPathScopedSeqKeys1743200000000 } from '../database/migrations/1743200000000-ContextPathScopedSeqKeys';
import { AddRefreshTokens1743400000000 } from '../database/migrations/1743400000000-AddRefreshTokens';
import { AddInviteCodes1745000000000 } from '../database/migrations/1745000000000-AddInviteCodes';
import { ReviseAccessMappingsDomainModel1745100000000 } from '../database/migrations/1745100000000-ReviseAccessMappingsDomainModel';
import { AddMessageFocus1745200000000 } from '../database/migrations/1745200000000-AddMessageFocus';
import { EnforceSshEnvironmentOwnerForeignKey1745300000000 } from '../database/migrations/1745300000000-EnforceSshEnvironmentOwnerForeignKey';
import { EnforceSshEnvironmentOwnerNotNull1745400000000 } from '../database/migrations/1745400000000-EnforceSshEnvironmentOwnerNotNull';

const dbType = process.env.DB_TYPE || 'sqlite';

let dataSourceConfig: any;

if (dbType === 'sqlite') {
  dataSourceConfig = {
    type: 'sqlite',
    database: process.env.DB_DATABASE || '/root/buddy/higo2/data/database/higo_office.db',
    synchronize: false,
    logging: true,
    entities: ['src/**/*.entity.ts'],
    migrations: [
      InitialSchema1700000000000,
      AddSectionType1710000000000,
      AddSectionError1710100000000,
      AddSectionToolExecutionState1740000000000,
      AddToolCallIdColumn1741800000000,
      AddMessageStopReason1742000000000,
      AddSSHEnvironment1742100000000,
      RemoveSshEnvStatus1742200000000,
      AddSshEnvironmentOwner1742300000000,
      AddSshProvisionFields1742500000000,
      AddSectionArgsReady1742600000000,
      AddSectionViewState1742700000000,
      AddMessageTarget1742800000000,
      AddSectionMemoryFields1742900000000,
      AddSectionMemoryRevisionSource1743000000000,
      AddMessageIdAndSectionMessageId1743100000000,
      ContextPathScopedSeqKeys1743200000000,
      AddRefreshTokens1743400000000,
      AddInviteCodes1745000000000,
      ReviseAccessMappingsDomainModel1745100000000,
      AddMessageFocus1745200000000,
      EnforceSshEnvironmentOwnerForeignKey1745300000000,
      EnforceSshEnvironmentOwnerNotNull1745400000000,
    ],
  };
} else {
  dataSourceConfig = {
    type: 'mysql',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    username: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'higo_office',
    synchronize: false,
    logging: true,
    entities: ['src/**/*.entity.ts'],
    migrations: [
      InitialSchema1700000000000,
      AddSectionType1710000000000,
      AddSectionError1710100000000,
      AddSectionToolExecutionState1740000000000,
      AddToolCallIdColumn1741800000000,
      AddMessageStopReason1742000000000,
      AddSSHEnvironment1742100000000,
      RemoveSshEnvStatus1742200000000,
      AddSshEnvironmentOwner1742300000000,
      AddSshProvisionFields1742500000000,
      AddSectionArgsReady1742600000000,
      AddSectionViewState1742700000000,
      AddMessageTarget1742800000000,
      AddSectionMemoryFields1742900000000,
      AddSectionMemoryRevisionSource1743000000000,
      AddMessageIdAndSectionMessageId1743100000000,
      ContextPathScopedSeqKeys1743200000000,
      AddRefreshTokens1743400000000,
      AddInviteCodes1745000000000,
      ReviseAccessMappingsDomainModel1745100000000,
      AddMessageFocus1745200000000,
      EnforceSshEnvironmentOwnerForeignKey1745300000000,
      EnforceSshEnvironmentOwnerNotNull1745400000000,
    ],
  };
}

export default new DataSource(dataSourceConfig);
