import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';

describe('AppController', () => {
  it('does not expose generated starter handlers', async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
    }).compile();

    expect(Object.getOwnPropertyNames(app.get(AppController).constructor.prototype)).toEqual([
      'constructor',
    ]);
    await app.close();
  });
});
