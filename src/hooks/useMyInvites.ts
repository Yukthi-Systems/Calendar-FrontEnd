import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { addDays, parseISO } from 'date-fns';
import { tokenAtom } from '../atoms/auth';
import { inviteFromServer } from '../data/taskSync';
import { withAuthRetry } from '../services/authRetry';
import { listMyInvites } from '../services/eventInvitees';

export const MY_INVITES_KEY = ['myInvites'] as const;

// Events I'm invited to between two local dates ('yyyy-MM-dd'), without the ones
// I declined. They aren't tasks of any view, so they have their own request.
export function useMyInvites(from: string, to: string, enabled: boolean) {
  const token = useAtomValue(tokenAtom);
  const query = useQuery({
    queryKey: [...MY_INVITES_KEY, from, to],
    queryFn: () =>
      withAuthRetry(token, t =>
        // A day of slack each side: all-day events are stored at UTC midnight.
        listMyInvites(
          t,
          addDays(parseISO(from), -1).toISOString(),
          addDays(parseISO(to), 2).toISOString(),
        ),
      ),
    enabled: enabled && !!token,
    placeholderData: keepPreviousData,
    // Invites are answered from the e-mail, so catch up on coming back here.
    refetchOnWindowFocus: 'always',
  });
  const { data } = query;
  const invites = useMemo(
    () =>
      enabled
        ? (data ?? [])
            .filter(i => i.response_status !== 'DECLINED')
            .map(inviteFromServer)
        : [],
    [data, enabled],
  );
  return { invites, failed: enabled && query.isError };
}
