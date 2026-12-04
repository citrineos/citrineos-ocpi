// SPDX-FileCopyrightText: 2026 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

/** Our own failure (e.g. tenant misconfiguration): 500 / OCPI 3000, never blamed on the client. */
export class InternalServerException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InternalServer';
  }
}
