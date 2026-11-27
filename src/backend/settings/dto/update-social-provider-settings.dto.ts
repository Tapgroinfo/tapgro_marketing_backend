import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  SOCIAL_FLOW_MODES,
  SOCIAL_PROVIDERS,
} from '../../../utils/platform.constants';

export class UpdateSocialMetaAppDto {
  @ApiPropertyOptional({ example: '123456789012345' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  appId?: string;

  @ApiPropertyOptional({
    description: 'Leave blank or ******** to keep existing secret',
  })
  @IsOptional()
  @IsString()
  appSecret?: string;

  @ApiPropertyOptional({ example: 'v21.0' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  graphVersion?: string;
}

export class UpdateSocialGoogleAppDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  clientId?: string;

  @ApiPropertyOptional({
    description: 'Leave blank or ******** to keep existing secret',
  })
  @IsOptional()
  @IsString()
  clientSecret?: string;

  @ApiPropertyOptional({
    description:
      'Must match Google Cloud console. Empty = APP_BASE_URL public connect callback.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  redirectUri?: string;
}

export class UpdateSocialProviderSettingsDto {
  @ApiPropertyOptional({ description: 'Enable social media features' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ enum: SOCIAL_PROVIDERS, default: 'zernio' })
  @IsOptional()
  @IsIn([...SOCIAL_PROVIDERS])
  provider?: string;

  @ApiPropertyOptional({
    enum: SOCIAL_FLOW_MODES,
    default: 'zernio',
    description:
      'zernio = connect/publish via Zernio. tapgro = TapGro calls Meta/Google APIs directly.',
  })
  @IsOptional()
  @IsIn([...SOCIAL_FLOW_MODES])
  flowMode?: string;

  @ApiPropertyOptional({
    description: 'Leave blank or ******** to keep existing key',
  })
  @IsOptional()
  @IsString()
  apiKey?: string;

  @ApiPropertyOptional({
    description: 'Leave blank or ******** to keep existing secret',
  })
  @IsOptional()
  @IsString()
  webhookSecret?: string;

  @ApiPropertyOptional({
    description: "Override the provider's default API base URL",
  })
  @IsOptional()
  @IsString()
  apiBaseUrl?: string;

  @ApiPropertyOptional({
    example: 'https://admin.tapgro.com/social/channels',
    description:
      'Admin panel page the browser returns to after connecting a channel. Gets ?social_connect=success|error&platform=&channelId=&message=',
  })
  @IsOptional()
  @IsString()
  panelRedirectUrl?: string;

  @ApiPropertyOptional({
    example: 'https://app.tapgro.com/social',
    description:
      'Customer app page or deep link to return to after a customer connects a channel. Same query params as panelRedirectUrl.',
  })
  @IsOptional()
  @IsString()
  customerRedirectUrl?: string;

  @ApiPropertyOptional({
    example: 'TapGro',
    description: 'Brand on the Zernio connect welcome screen',
  })
  @IsOptional()
  @IsString()
  brandName?: string;

  @ApiPropertyOptional({ description: 'Logo URL for the welcome screen' })
  @IsOptional()
  @IsString()
  logoUrl?: string;

  @ApiPropertyOptional({ type: UpdateSocialMetaAppDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateSocialMetaAppDto)
  meta?: UpdateSocialMetaAppDto;

  @ApiPropertyOptional({ type: UpdateSocialGoogleAppDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateSocialGoogleAppDto)
  google?: UpdateSocialGoogleAppDto;
}
