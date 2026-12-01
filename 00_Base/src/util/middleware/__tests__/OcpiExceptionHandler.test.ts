// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

// citrineos-base is ESM-only under jest: stub the two names the handler uses
jest.mock('@zetra/citrineos-base', () => ({
  HttpStatus: { BAD_REQUEST: 400, INTERNAL_SERVER_ERROR: 500 },
  UnauthorizedException: class UnauthorizedException extends Error {},
}));

import { OcpiExceptionHandler } from '../OcpiExceptionHandler';
import { InternalServerException } from '../../../exception/InternalServerException';
import { InvalidParamException } from '../../../exception/InvalidParamException';
import { OcpiResponseStatusCode } from '../../../model/OcpiResponse';

describe('OcpiExceptionHandler', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  const handle = async (error: Error) => {
    const context: { status?: number; body?: string; type?: string } = {};
    await new OcpiExceptionHandler().use(context as any, () =>
      Promise.reject(error),
    );
    return { status: context.status, body: JSON.parse(context.body!) };
  };

  it('answers an InternalServerException as our failure: 500 / 3000', async () => {
    const { status, body } = await handle(
      new InternalServerException('malformed party id'),
    );

    expect(status).toBe(500);
    expect(body.status_code).toBe(OcpiResponseStatusCode.ServerGenericError);
    expect(body.status_message).toBe('malformed party id');
  });

  it("answers an InvalidParamException as the client's fault: 400 / 2001", async () => {
    const { status, body } = await handle(new InvalidParamException('bad'));

    expect(status).toBe(400);
    expect(body.status_code).toBe(
      OcpiResponseStatusCode.ClientInvalidOrMissingParameters,
    );
  });
});
