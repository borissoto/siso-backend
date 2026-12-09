import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BlockListener,
  Contract,
  Gateway,
  Network,
  Wallets,
} from 'fabric-network';
import { readFile } from 'node:fs/promises';
import { randomInt, randomUUID } from 'node:crypto';

export interface AnchorBatchResult {
  txId: string;
  blockNumber: number;
}

export interface FabricAnchorInput {
  hash: string;
  hashAnterior: string | null;
  organizacionId: string;
  entidad: string;
  entidadId: string;
}

interface FabricSettings {
  connectionProfilePath: string;
  walletPath: string;
  identity: string;
  channel: string;
  chaincode: string;
}

interface ContractResult {
  txId: string;
  blockNumber?: number;
}

@Injectable()
export class FabricService {
  private readonly logger = new Logger(FabricService.name);
  private readonly observedBlocks = new Map<string, number>();
  private readonly blockWaiters = new Map<
    string,
    (blockNumber: number) => void
  >();

  constructor(private readonly config: ConfigService) {}

  async submitAnchorBatch(
    hashes: FabricAnchorInput[],
  ): Promise<AnchorBatchResult> {
    const settings = this.readSettings();
    if (!settings) {
      if (this.isDevelopment()) {
        return this.mockResult('Fabric connection settings are not configured');
      }
      throw new ServiceUnavailableException(
        'Fabric is not configured; production anchoring requires a real Fabric connection',
      );
    }

    const gateway = new Gateway();
    let network: Network | undefined;
    let blockListener: BlockListener | undefined;
    let submitStarted = false;
    try {
      const connectionProfile = JSON.parse(
        await readFile(settings.connectionProfilePath, 'utf8'),
      ) as Record<string, unknown>;
      const wallet = await Wallets.newFileSystemWallet(settings.walletPath);
      if (!(await wallet.get(settings.identity))) {
        throw new Error(
          `Fabric identity "${settings.identity}" was not found in the wallet`,
        );
      }

      await gateway.connect(connectionProfile, {
        wallet,
        identity: settings.identity,
        discovery: {
          enabled: true,
          asLocalhost: this.isDevelopment(),
        },
      });
      network = await gateway.getNetwork(settings.channel);
      const contract: Contract = network.getContract(settings.chaincode);
      blockListener = await network.addBlockListener(
        (block) => this.captureBlock(block),
        { type: 'full' },
      );

      submitStarted = true;
      const response = await contract.submitTransaction(
        'anchorBatch',
        JSON.stringify(hashes),
      );
      const result = this.parseContractResult(response);
      const blockNumber =
        result.blockNumber ?? (await this.waitForBlock(result.txId));
      return { txId: result.txId, blockNumber };
    } catch (error) {
      if (this.isDevelopment() && !submitStarted) {
        return this.mockResult(this.errorMessage(error));
      }
      throw new ServiceUnavailableException(
        `Fabric anchorBatch failed: ${this.errorMessage(error)}`,
      );
    } finally {
      if (network && blockListener) {
        try {
          network.removeBlockListener(blockListener);
        } catch (error) {
          this.logger.warn(
            `Could not remove Fabric block listener: ${this.errorMessage(error)}`,
          );
        }
      }
      try {
        gateway.disconnect();
      } catch (error) {
        this.logger.warn(
          `Could not disconnect Fabric gateway: ${this.errorMessage(error)}`,
        );
      }
    }
  }

  private readSettings(): FabricSettings | null {
    const settings = {
      connectionProfilePath: this.config.get<string>(
        'FABRIC_CONNECTION_PROFILE_PATH',
      ),
      walletPath: this.config.get<string>('FABRIC_WALLET_PATH'),
      identity: this.config.get<string>('FABRIC_IDENTITY'),
      channel: this.config.get<string>('FABRIC_CHANNEL'),
      chaincode: this.config.get<string>('FABRIC_CHAINCODE'),
    };
    if (Object.values(settings).some((value) => !value?.trim())) return null;
    return settings as FabricSettings;
  }

  private async captureBlock(
    block: Parameters<BlockListener>[0],
  ): Promise<void> {
    const blockNumber = Number(block.blockNumber.toString());
    if (!Number.isSafeInteger(blockNumber)) {
      this.logger.warn(
        'Received a Fabric block number outside the safe integer range',
      );
      return;
    }

    try {
      for (const transaction of block.getTransactionEvents()) {
        if (!transaction.isValid) continue;
        this.observedBlocks.set(transaction.transactionId, blockNumber);
        this.blockWaiters.get(transaction.transactionId)?.(blockNumber);
      }
      if (this.observedBlocks.size > 2000) this.observedBlocks.clear();
    } catch (error) {
      this.logger.warn(
        `Could not read Fabric block transactions: ${this.errorMessage(error)}`,
      );
    }
  }

  private parseContractResult(response: Buffer): ContractResult {
    const serialized = response.toString('utf8').trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(serialized) as unknown;
    } catch {
      if (/^[a-f\d]{64}$/i.test(serialized)) return { txId: serialized };
      throw new Error('anchorBatch must return JSON metadata containing txId');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('anchorBatch returned invalid transaction metadata');
    }
    const result = parsed as Record<string, unknown>;
    if (typeof result.txId !== 'string' || !result.txId.trim()) {
      throw new Error('anchorBatch response must include txId');
    }

    let blockNumber: number | undefined;
    if (result.blockNumber !== undefined) {
      blockNumber =
        typeof result.blockNumber === 'string'
          ? Number(result.blockNumber)
          : (result.blockNumber as number);
      if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
        throw new Error('anchorBatch response contains an invalid blockNumber');
      }
    }
    return { txId: result.txId, blockNumber };
  }

  private async waitForBlock(txId: string): Promise<number> {
    const observed = this.observedBlocks.get(txId);
    if (observed !== undefined) return observed;

    return new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.blockWaiters.delete(txId);
        reject(
          new Error(`Timed out waiting for Fabric block containing ${txId}`),
        );
      }, 15_000);
      this.blockWaiters.set(txId, (blockNumber) => {
        clearTimeout(timeout);
        this.blockWaiters.delete(txId);
        resolve(blockNumber);
      });
    });
  }

  private mockResult(reason: string): AnchorBatchResult {
    this.logger.warn(`Using development Fabric mock: ${reason}`);
    return {
      txId: `mock-tx-${randomUUID()}`,
      blockNumber: randomInt(1, 1_000_000),
    };
  }

  private isDevelopment(): boolean {
    return this.config.get<string>('NODE_ENV', 'development') === 'development';
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
