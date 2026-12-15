import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteGoogleContact,
  normalizePerson,
  updateGoogleContact,
} from './googleContacts.ts';

test('normalizePerson extracts safe fields and rejects non-HTTPS photo URLs', () => {
  const person = normalizePerson(
    {
      resourceName: 'people/c123456',
      etag: 'etag-1',
      names: [{ displayName: 'Ada Lovelace', givenName: 'Ada', familyName: 'Lovelace' }],
      emailAddresses: [{ value: 'ada@example.com' }],
      phoneNumbers: [{ value: '+1 555-0100' }],
      organizations: [{ name: 'Analytical Engines', title: 'Lead Engineer' }],
      addresses: [{ formattedValue: '10 Downing St' }],
      birthdays: [{ date: { year: 1815, month: 12, day: 10 } }],
      photos: [{ url: 'javascript:alert(1)' }, { url: 'https://lh3.googleusercontent.com/avatar.jpg' }],
    },
    'connections'
  );

  assert.equal(person.displayName, 'Ada Lovelace');
  assert.equal(person.emails[0], 'ada@example.com');
  assert.equal(person.phones[0], '+1 555-0100');
  assert.equal(person.birthday, '1815-12-10');
  assert.equal(person.photoUrl, undefined);

  const safePhotoPerson = normalizePerson(
    {
      resourceName: 'people/c999',
      photos: [{ url: 'https://lh3.googleusercontent.com/avatar.jpg' }],
    },
    'connections'
  );
  assert.equal(safePhotoPerson.photoUrl, 'https://lh3.googleusercontent.com/avatar.jpg');
});

test('updateGoogleContact and deleteGoogleContact reject invalid resource names before fetching', async () => {
  await assert.rejects(
    () =>
      updateGoogleContact('token-123', '../evil/path', undefined, {
        givenName: 'Test',
        familyName: '',
        email: '',
        phone: '',
        organization: '',
        jobTitle: '',
      }),
    /Invalid contact resource identifier/
  );

  await assert.rejects(
    () => deleteGoogleContact('token-123', 'https://evil.example/people/1'),
    /Invalid contact resource identifier/
  );
});
