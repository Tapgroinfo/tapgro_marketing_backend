import { Injectable } from '@nestjs/common';
import { SettingsService } from '../../settings/settings.service';
import type { SocialFlowMode } from '../../../utils/platform.constants';
import { TapgroFlowService } from './tapgro.flow';

/**
 * Resolves global (and per-channel) flow mode.
 * Zernio work stays on ZernioClient; TapGro-own uses TapgroFlowService.
 */
@Injectable()
export class SocialFlowFactory {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly tapgro: TapgroFlowService,
  ) {}

  async getGlobalFlowMode(): Promise<SocialFlowMode> {
    const config = await this.settingsService.getSocialProviderConfig();
    return config.flowMode === 'tapgro' ? 'tapgro' : 'zernio';
  }

  resolveChannelFlowMode(channel: {
    flowMode?: string;
  }): SocialFlowMode {
    return channel.flowMode === 'tapgro' ? 'tapgro' : 'zernio';
  }

  getTapgro(): TapgroFlowService {
    return this.tapgro;
  }
}
