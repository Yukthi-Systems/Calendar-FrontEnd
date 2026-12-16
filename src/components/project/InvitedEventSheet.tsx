import { Text, View } from 'react-native';
import { format, parseISO } from 'date-fns';
import { INVITE_STATUS_INFO } from '../../data/inviteResponse';
import type { WorkItem } from '../../data/types';
import type { InviteResponseStatus } from '../../services/types';
import { Badge, RichText, Sheet, SheetBody, SheetHeader } from '../ui';
import { Property, StatusBadge } from './shared';

const when = (date: string, time: string | null) =>
  `${format(parseISO(date), 'EEE, MMM d, yyyy')}${time ? ` · ${time}` : ''}`;

const ANSWER_HINT: Record<InviteResponseStatus, string> = {
  PENDING: 'To answer, use the buttons in your invitation email.',
  ACCEPTED:
    'You’ve accepted. Can’t make it? Change your answer from your invitation email.',
  MAYBE:
    'You answered maybe. Once you’re sure, accept or decline from your invitation email.',
  DECLINED:
    'You’ve declined. To change your answer, use your invitation email.',
};

// An event I'm invited to — view only. Answering happens from the e-mail.
export function InvitedEventSheet({
  item,
  onClose,
}: {
  item: WorkItem | null;
  onClose: () => void;
}) {
  return (
    <Sheet visible={!!item} onClose={onClose}>
      {item?.invite ? (
        <>
          <SheetHeader
            eyebrow={
              <Text className="text-xs text-text-subtle">
                You’re invited to this event
              </Text>
            }
            title={item.title}
            onClose={onClose}
          />
          <SheetBody>
            {item.description ? (
              <RichText className="mb-5">{item.description}</RichText>
            ) : null}
            <View className="rounded-xl border border-border-main">
              <Property first label="Your answer">
                <Badge {...INVITE_STATUS_INFO[item.invite.status]} dot />
              </Property>
              <Property label="Organizer">
                <Text className="text-sm text-text-heading">
                  {item.invite.organizer}
                </Text>
              </Property>
              <Property label="Starts">
                <Text className="text-sm text-text-heading">
                  {when(item.start, item.startTime)}
                </Text>
              </Property>
              <Property label="Ends">
                <Text className="text-sm text-text-heading">
                  {when(item.end, item.endTime)}
                </Text>
              </Property>
              <Property label="Status">
                <StatusBadge status={item.status} />
              </Property>
            </View>
            <Text className="mt-4 text-xs text-text-subtle">
              {ANSWER_HINT[item.invite.status]}
            </Text>
          </SheetBody>
        </>
      ) : null}
    </Sheet>
  );
}
