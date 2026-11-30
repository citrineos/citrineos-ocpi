// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { gql } from 'graphql-request';

export const GET_TRANSACTIONS_QUERY = gql`
  query GetTransactions(
    $offset: Int
    $limit: Int
    $where: Transactions_bool_exp!
  ) {
    Transactions(
      offset: $offset
      limit: $limit
      order_by: { createdAt: asc }
      where: $where
    ) {
      tenant: Tenant {
        countryCode
        partyId
      }
      id
      stationId
      transactionId
      isActive
      chargingState
      timeSpentCharging
      totalKwh
      meterStart
      stoppedReason
      remoteStartId
      totalCost
      startTime
      endTime
      createdAt
      updatedAt
      evseId
      connectorId
      locationId
      authorizationId
      tariffId
      transactionEvents: TransactionEvents {
        id
        eventType
        EvseType {
          id
        }
        transactionInfo
      }
      startTransaction: StartTransaction {
        timestamp
      }
      stopTransaction: StopTransaction {
        timestamp
      }
      meterValues: MeterValues {
        timestamp
        sampledValue
      }
    }
  }
`;

export const GET_TRANSACTION_BY_TRANSACTION_ID_QUERY = gql`
  query GetTransactionByTransactionId($transactionId: String!) {
    Transactions(where: { transactionId: { _eq: $transactionId } }) {
      tenant: Tenant {
        countryCode
        partyId
      }
      id
      stationId
      transactionId
      isActive
      chargingState
      timeSpentCharging
      totalKwh
      meterStart
      stoppedReason
      remoteStartId
      totalCost
      startTime
      endTime
      createdAt
      updatedAt
      evseId
      connectorId
      locationId
      authorizationId
      tariffId
      authorization: Authorization {
        id
        idToken
        idTokenType
        additionalInfo
        status
        realTimeAuth
        language1
        createdAt
        updatedAt
        groupAuthorization: GroupAuthorization {
          idToken
        }
        tenants {
          tenant {
            countryCode
            partyId
          }
        }
        tenantPartner: TenantPartner {
          id
          countryCode
          partyId
          partnerProfileOCPI
          tenant: Tenant {
            id
            countryCode
            partyId
          }
        }
        roamingPartnerId
        ocpiAuthMethod
        ocpiAuthReference
        roamingPartner: RoamingPartner {
          id
          countryCode
          partyId
        }
      }
      chargingStation: ChargingStation {
        id
        isOnline
        protocol
      }
      transactionEvents: TransactionEvents {
        id
        eventType
        EvseType {
          id
        }
        transactionInfo
      }
      startTransaction: StartTransaction {
        timestamp
      }
      stopTransaction: StopTransaction {
        timestamp
      }
      meterValues: MeterValues {
        timestamp
        sampledValue
      }
    }
  }
`;

// OCPI Session ids carry Transactions.id (see util/OcpiObjectId.ts): look the transaction
// up by primary key, within the tenant the session id belongs to.
export const GET_TRANSACTION_BY_ID_QUERY = gql`
  query GetTransactionById($id: Int!, $tenantId: Int!) {
    Transactions(where: { id: { _eq: $id }, tenantId: { _eq: $tenantId } }) {
      id
      transactionId
      isActive
      remoteStartId
      authorization: Authorization {
        tenantPartner: TenantPartner {
          id
          countryCode
          partyId
        }
        roamingPartner: RoamingPartner {
          id
          countryCode
          partyId
        }
      }
      chargingStation: ChargingStation {
        id
        isOnline
        protocol
      }
    }
  }
`;
