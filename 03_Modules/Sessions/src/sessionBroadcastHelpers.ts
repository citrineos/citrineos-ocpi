// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0
import type { TransactionDto } from '@zetra/citrineos-base';
import type {
  GetTransactionForBroadcastQueryResult,
  GetTransactionForBroadcastQueryVariables,
  OcpiGraphqlClient,
} from '@citrineos/ocpi-base';
import { GET_TRANSACTION_FOR_BROADCAST_QUERY } from '@citrineos/ocpi-base';
import type { Logger } from 'tslog';
import type { ILogObj } from 'tslog';

/**
 * Loads the transaction of a Transactions event by primary key (Transactions.id, always in
 * the event payload). The OCPP transactionId is only unique per station.
 */
export async function getTransactionForBroadcast(
  ocpiGraphqlClient: OcpiGraphqlClient,
  logger: Logger<ILogObj>,
  id: number | null | undefined,
  context: string,
): Promise<TransactionDto | undefined> {
  if (id == null) {
    logger.error(
      `Transaction event without id (${context}), cannot broadcast.`,
    );
    return undefined;
  }
  const response = await ocpiGraphqlClient.request<
    GetTransactionForBroadcastQueryResult,
    GetTransactionForBroadcastQueryVariables
  >(GET_TRANSACTION_FOR_BROADCAST_QUERY, { id });

  const transaction = response.Transactions[0] as TransactionDto | undefined;
  if (!transaction) {
    logger.error(
      `Transaction not found for id ${id} (${context}), cannot broadcast.`,
    );
    return undefined;
  }
  return transaction;
}

export function getTokenOwnerPartnerId(
  transaction: TransactionDto,
): number | undefined {
  return transaction.authorization?.tenantPartner?.id ?? undefined;
}
