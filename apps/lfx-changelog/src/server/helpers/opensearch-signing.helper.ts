// Copyright The Linux Foundation and each contributor to LFX.
// SPDX-License-Identifier: MIT

import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { AwsSigv4Signer } from '@opensearch-project/opensearch/aws-v3';

import type { AwsSigv4SignerResponse } from '@opensearch-project/opensearch/aws-v3';

type AwsCredentials = Awaited<ReturnType<ReturnType<typeof defaultProvider>>>;

/** Bounds a credential fetch, which the signer otherwise waits on without the request timeout. */
const CREDENTIALS_TIMEOUT_MS = 10_000;

export interface OpenSearchSigningConfig {
  enabled: boolean;
  region: string;
}

/**
 * Reads OPENSEARCH_AWS_SIGV4 and OPENSEARCH_AWS_REGION. The flag is case-insensitive
 * and trimmed. Signing is off only when the flag is absent or "false"; any value
 * other than "true", including a blank one, throws,
 * as does a missing region when signing is on, so a misconfigured deploy fails
 * at startup instead of sending unsigned requests.
 */
export function readOpenSearchSigningConfig(env: NodeJS.ProcessEnv = process.env): OpenSearchSigningConfig {
  const raw = env['OPENSEARCH_AWS_SIGV4']?.trim().toLowerCase();
  if (raw !== undefined && raw !== 'true' && raw !== 'false') {
    throw new Error(`Invalid OPENSEARCH_AWS_SIGV4 value "${env['OPENSEARCH_AWS_SIGV4']}": expected "true" or "false"`);
  }

  const enabled = raw === 'true';
  // A blank or whitespace-only value falls through to the next variable.
  const region = [env['OPENSEARCH_AWS_REGION'], env['AWS_REGION'], env['AWS_DEFAULT_REGION']].map((v) => v?.trim()).find(Boolean) ?? '';
  if (enabled && !region) {
    throw new Error('An AWS region is required for OpenSearch signing: set OPENSEARCH_AWS_REGION or AWS_REGION');
  }

  return { enabled, region };
}

/**
 * Returns Client options that sign requests with AWS SigV4 (service "es") using the
 * default credential chain, which picks up the IRSA web identity token in EKS.
 * defaultProvider() caches credentials and shares one in-flight refresh between callers.
 */
export function createOpenSearchSigner(region: string): AwsSigv4SignerResponse {
  const credentialsProvider = defaultProvider();

  return AwsSigv4Signer({
    region,
    service: 'es',
    getCredentials: () => withTimeout(credentialsProvider(), CREDENTIALS_TIMEOUT_MS),
  });
}

function withTimeout(promise: Promise<AwsCredentials>, ms: number): Promise<AwsCredentials> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms retrieving AWS credentials for OpenSearch signing`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
