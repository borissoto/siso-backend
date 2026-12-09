import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FabricService } from './fabric.service';

describe('FabricService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses a warned mock result when Fabric is unavailable in development', async () => {
    const config = {
      get: (key: string, defaultValue?: string) =>
        key === 'NODE_ENV' ? defaultValue : undefined,
    } as unknown as ConfigService;
    const service = new FabricService(config);
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const result = await service.submitAnchorBatch([]);

    expect(result.txId).toMatch(/^mock-tx-/);
    expect(Number.isSafeInteger(result.blockNumber)).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Using development Fabric mock'),
    );
  });

  it('does not use a mock when Fabric is unavailable in production', async () => {
    const config = {
      get: (key: string) => (key === 'NODE_ENV' ? 'production' : undefined),
    } as unknown as ConfigService;
    const service = new FabricService(config);

    await expect(service.submitAnchorBatch([])).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
