export interface ContactEntry {
  resourceName: string;
  etag?: string;
  displayName: string;
  givenName: string;
  familyName: string;
  emails: string[];
  phones: string[];
  organization: string;
  jobTitle: string;
  addresses: string[];
  birthday?: string;
  gender?: string;
  photoUrl?: string;
  source: 'connections' | 'other' | 'directory' | 'profile';
}

export interface ContactDraft {
  givenName: string;
  familyName: string;
  email: string;
  phone: string;
  organization: string;
  jobTitle: string;
}

export class PeopleAuthExpiredError extends Error {
  constructor(message = 'Your Google Contacts session expired. Please sign in with Google again.') {
    super(message);
    this.name = 'PeopleAuthExpiredError';
  }
}

interface RawPerson {
  resourceName?: string;
  etag?: string;
  names?: Array<{ displayName?: string; givenName?: string; familyName?: string }>;
  emailAddresses?: Array<{ value?: string }>;
  phoneNumbers?: Array<{ value?: string }>;
  organizations?: Array<{ name?: string; title?: string }>;
  addresses?: Array<{ formattedValue?: string }>;
  birthdays?: Array<{ text?: string; date?: { year?: number; month?: number; day?: number } }>;
  genders?: Array<{ formattedValue?: string; value?: string }>;
  photos?: Array<{ url?: string; default?: boolean }>;
}

function sanitizeHttpsPhotoUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function formatBirthday(raw: RawPerson['birthdays']): string | undefined {
  const b = raw?.[0];
  if (!b) return undefined;
  if (b.text) return b.text;
  if (b.date?.month && b.date?.day) {
    const m = String(b.date.month).padStart(2, '0');
    const d = String(b.date.day).padStart(2, '0');
    return b.date.year ? `${b.date.year}-${m}-${d}` : `${m}-${d}`;
  }
  return undefined;
}

export function normalizePerson(
  raw: RawPerson,
  source: ContactEntry['source']
): ContactEntry {
  const primaryName = raw.names?.[0];
  const emails = (raw.emailAddresses ?? [])
    .map((e) => e.value?.trim())
    .filter((v): v is string => Boolean(v));
  const phones = (raw.phoneNumbers ?? [])
    .map((p) => p.value?.trim())
    .filter((v): v is string => Boolean(v));
  const org = raw.organizations?.[0];
  const addresses = (raw.addresses ?? [])
    .map((a) => a.formattedValue?.trim())
    .filter((v): v is string => Boolean(v));
  const nonDefaultPhoto = raw.photos?.find((p) => !p.default)?.url ?? raw.photos?.[0]?.url;

  const displayName =
    primaryName?.displayName?.trim() ||
    [primaryName?.givenName, primaryName?.familyName].filter(Boolean).join(' ').trim() ||
    emails[0] ||
    phones[0] ||
    'Unnamed Contact';

  return {
    resourceName: raw.resourceName || '',
    etag: raw.etag,
    displayName,
    givenName: primaryName?.givenName?.trim() || '',
    familyName: primaryName?.familyName?.trim() || '',
    emails,
    phones,
    organization: org?.name?.trim() || '',
    jobTitle: org?.title?.trim() || '',
    addresses,
    birthday: formatBirthday(raw.birthdays),
    gender: raw.genders?.[0]?.formattedValue || raw.genders?.[0]?.value,
    photoUrl: sanitizeHttpsPhotoUrl(nonDefaultPhoto),
    source,
  };
}

async function peopleRequest<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  if (!accessToken.trim()) {
    throw new PeopleAuthExpiredError();
  }

  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (res.status === 401) {
    throw new PeopleAuthExpiredError();
  }

  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
    } | null;
    throw new Error(
      errJson?.error?.message || `Google People API request failed (${res.status}).`
    );
  }

  if (res.status === 204) {
    return {} as T;
  }
  return (await res.json()) as T;
}

export async function fetchMyContacts(accessToken: string): Promise<ContactEntry[]> {
  const params = new URLSearchParams({
    personFields: 'names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,photos',
    pageSize: '100',
    sortOrder: 'FIRST_NAME_ASCENDING',
  });
  const data = await peopleRequest<{ connections?: RawPerson[] }>(
    `https://people.googleapis.com/v1/people/me/connections?${params.toString()}`,
    accessToken
  );
  return (data.connections ?? []).map((p) => normalizePerson(p, 'connections'));
}

export async function searchGoogleContacts(
  accessToken: string,
  query: string
): Promise<ContactEntry[]> {
  const trimmed = query.trim();
  if (!trimmed) return fetchMyContacts(accessToken);

  const params = new URLSearchParams({
    query: trimmed.slice(0, 120),
    readMask: 'names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,photos',
    pageSize: '30',
  });
  const data = await peopleRequest<{ results?: Array<{ person?: RawPerson }> }>(
    `https://people.googleapis.com/v1/people:searchContacts?${params.toString()}`,
    accessToken
  );
  return (data.results ?? [])
    .map((r) => r.person)
    .filter((p): p is RawPerson => Boolean(p))
    .map((p) => normalizePerson(p, 'connections'));
}

export async function fetchOtherContacts(accessToken: string): Promise<ContactEntry[]> {
  const params = new URLSearchParams({
    readMask: 'names,emailAddresses,phoneNumbers,photos',
    pageSize: '50',
  });
  const data = await peopleRequest<{ otherContacts?: RawPerson[] }>(
    `https://people.googleapis.com/v1/otherContacts?${params.toString()}`,
    accessToken
  );
  return (data.otherContacts ?? []).map((p) => normalizePerson(p, 'other'));
}

export async function fetchDirectoryContacts(accessToken: string): Promise<ContactEntry[]> {
  const params = new URLSearchParams({
    readMask: 'names,emailAddresses,phoneNumbers,organizations,photos',
    sources: 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE',
    pageSize: '50',
  });
  const data = await peopleRequest<{ people?: RawPerson[] }>(
    `https://people.googleapis.com/v1/people:listDirectoryPeople?${params.toString()}`,
    accessToken
  );
  return (data.people ?? []).map((p) => normalizePerson(p, 'directory'));
}

export async function fetchMyProfile(accessToken: string): Promise<ContactEntry> {
  const params = new URLSearchParams({
    personFields:
      'names,emailAddresses,phoneNumbers,addresses,birthdays,genders,organizations,photos',
  });
  const data = await peopleRequest<RawPerson>(
    `https://people.googleapis.com/v1/people/me?${params.toString()}`,
    accessToken
  );
  return normalizePerson(data, 'profile');
}

function buildPersonPayload(draft: ContactDraft, etag?: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    names: [
      {
        givenName: draft.givenName.trim(),
        familyName: draft.familyName.trim(),
      },
    ],
    emailAddresses: draft.email.trim() ? [{ value: draft.email.trim() }] : [],
    phoneNumbers: draft.phone.trim() ? [{ value: draft.phone.trim() }] : [],
    organizations:
      draft.organization.trim() || draft.jobTitle.trim()
        ? [{ name: draft.organization.trim(), title: draft.jobTitle.trim() }]
        : [],
  };
  if (etag) {
    payload.etag = etag;
  }
  return payload;
}

export async function createGoogleContact(
  accessToken: string,
  draft: ContactDraft
): Promise<ContactEntry> {
  const created = await peopleRequest<RawPerson>(
    'https://people.googleapis.com/v1/people:createContact?personFields=names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,photos',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(buildPersonPayload(draft)),
    }
  );
  return normalizePerson(created, 'connections');
}

export async function updateGoogleContact(
  accessToken: string,
  resourceName: string,
  etag: string | undefined,
  draft: ContactDraft
): Promise<ContactEntry> {
  if (!/^people\/[a-zA-Z0-9_-]+$/.test(resourceName)) {
    throw new Error('Invalid contact resource identifier.');
  }
  const params = new URLSearchParams({
    updatePersonFields: 'names,emailAddresses,phoneNumbers,organizations',
    personFields: 'names,emailAddresses,phoneNumbers,organizations,addresses,birthdays,photos',
  });
  const updated = await peopleRequest<RawPerson>(
    `https://people.googleapis.com/v1/${resourceName}:updateContact?${params.toString()}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(buildPersonPayload(draft, etag)),
    }
  );
  return normalizePerson(updated, 'connections');
}

export async function deleteGoogleContact(
  accessToken: string,
  resourceName: string
): Promise<void> {
  if (!/^people\/[a-zA-Z0-9_-]+$/.test(resourceName)) {
    throw new Error('Invalid contact resource identifier.');
  }
  await peopleRequest<Record<string, never>>(
    `https://people.googleapis.com/v1/${resourceName}:deleteContact`,
    accessToken,
    { method: 'DELETE' }
  );
}
