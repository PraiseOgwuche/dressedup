import { Alert } from 'react-native';

import { ReportReason, ReportTarget } from '../types';
import { socialAPI } from './api';
import { getApiErrorMessage } from './errors';

type Subject = {
  type: ReportTarget;
  id: number;
  authorId: number;
  authorName: string;
  /** Called once the content should no longer be on screen. */
  onHidden: () => void;
};

const NOUN: Record<ReportTarget, string> = { post: 'post', comment: 'comment', listing: 'listing' };

const REASONS: { reason: ReportReason; label: string }[] = [
  { reason: 'inappropriate', label: 'Inappropriate' },
  { reason: 'harassment', label: 'Harassment' },
  { reason: 'spam', label: 'Spam or a scam' },
];

/** Report or block menu for something another person shared. */
export function openModerationMenu(subject: Subject): void {
  const noun = NOUN[subject.type];
  Alert.alert(subject.authorName, undefined, [
    { text: `Report ${noun}`, onPress: () => askReason(subject) },
    { text: `Block ${subject.authorName}`, style: 'destructive', onPress: () => confirmBlock(subject) },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

function askReason(subject: Subject): void {
  const noun = NOUN[subject.type];
  Alert.alert(`Report ${noun}`, "What's wrong with it?", [
    ...REASONS.map(({ reason, label }) => ({
      text: label,
      onPress: async () => {
        try {
          await socialAPI.report(subject.type, subject.id, reason);
          subject.onHidden();
          Alert.alert('Thanks for telling us', `You won't see this ${noun} again.`);
        } catch (error) {
          Alert.alert('Error', getApiErrorMessage(error, 'Could not send that report.'));
        }
      },
    })),
    { text: 'Cancel', style: 'cancel' as const },
  ]);
}

function confirmBlock(subject: Subject): void {
  Alert.alert(
    `Block ${subject.authorName}?`,
    "You won't see each other's posts, comments or listings. You can undo this in your profile.",
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: async () => {
          try {
            await socialAPI.blockUser(subject.authorId);
            subject.onHidden();
          } catch (error) {
            Alert.alert('Error', getApiErrorMessage(error, 'Could not block them.'));
          }
        },
      },
    ],
  );
}
