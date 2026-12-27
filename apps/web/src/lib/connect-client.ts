import type { ConnectAccountLinkDto, ConnectStatusDto } from '@onetickets/shared';

export async function fetchConnectStatus(organisationId: string): Promise<ConnectStatusDto | null> {
  try {
    const response = await fetch(
      `/api/organisations/${encodeURIComponent(organisationId)}/connect`,
      { cache: 'no-store' },
    );
    if (!response.ok) return null;
    return (await response.json()) as ConnectStatusDto;
  } catch {
    return null;
  }
}

export async function createConnectAccountLink(
  organisationId: string,
  returnPath: string,
): Promise<{ url?: string; status: number; code?: string }> {
  const response = await fetch(
    `/api/organisations/${encodeURIComponent(organisationId)}/connect/account-link`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ returnPath }),
    },
  );
  if (!response.ok) {
    let code: string | undefined;
    try {
      const body = (await response.json()) as { code?: string };
      code = body.code;
    } catch {
      // ignore
    }
    return { status: response.status, code };
  }
  const body = (await response.json()) as ConnectAccountLinkDto;
  return { url: body.url, status: 200 };
}
