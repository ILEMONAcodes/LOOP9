import { Injectable } from '@nestjs/common';

export interface RenderedTemplate {
  title: string;
  body: string;
}

@Injectable()
export class NotificationTemplatesService {
  render(
    eventType: string,
    locale: string = 'de',
    payload: Record<string, unknown> = {},
  ): RenderedTemplate {
    const isEn = locale.toLowerCase().startsWith('en');

    switch (eventType) {
      case 'leave.requested':
        return {
          title: isEn ? 'New Leave Request' : 'Neuer Urlaubsantrag',
          body: isEn
            ? 'An employee has submitted a leave request for review.'
            : 'Ein Mitarbeiter hat einen Urlaubsantrag zur Prüfung eingereicht.',
        };

      case 'leave.approved':
        return {
          title: isEn ? 'Leave Request Approved' : 'Urlaubsantrag genehmigt',
          body: isEn
            ? 'Your leave request has been approved.'
            : 'Dein Urlaubsantrag wurde genehmigt.',
        };

      case 'leave.rejected':
        return {
          title: isEn ? 'Leave Request Rejected' : 'Urlaubsantrag abgelehnt',
          body: isEn
            ? 'Your leave request has been rejected.'
            : 'Dein Urlaubsantrag wurde abgelehnt.',
        };

      case 'task.assigned': {
        const titleStr = typeof payload.title === 'string' ? payload.title : undefined;
        return {
          title: isEn ? 'New Task Assigned' : 'Neue Aufgabe zugewiesen',
          body: titleStr
            ? (isEn ? `You have been assigned to: ${titleStr}` : `Dir wurde eine Aufgabe zugewiesen: ${titleStr}`)
            : (isEn ? 'A new task has been assigned to you.' : 'Dir wurde eine neue Aufgabe zugewiesen.'),
        };
      }

      case 'task.status.changed': {
        const statusStr = typeof payload.status === 'string' ? payload.status : undefined;
        return {
          title: isEn ? 'Task Status Updated' : 'Aufgabenstatus geändert',
          body: statusStr
            ? (isEn ? `Task status changed to ${statusStr}` : `Aufgabenstatus geändert zu ${statusStr}`)
            : (isEn ? 'A task status has been updated.' : 'Der Status einer Aufgabe wurde aktualisiert.'),
        };
      }

      case 'chat.message.created': {
        const roomStr = typeof payload.roomName === 'string' ? payload.roomName : undefined;
        return {
          title: isEn ? 'New Chat Message' : 'Neue Chat-Nachricht',
          body: roomStr
            ? (isEn ? `New message in ${roomStr}` : `Neue Nachricht in ${roomStr}`)
            : (isEn ? 'You received a new chat message.' : 'Du hast eine neue Chat-Nachricht erhalten.'),
        };
      }

      case 'time.entry.corrected':
        return {
          title: isEn ? 'Time Entry Corrected' : 'Zeiteintrag korrigiert',
          body: isEn
            ? 'A time entry was corrected by management.'
            : 'Ein Zeiteintrag wurde durch die Leitung korrigiert.',
        };

      case 'time.shift.flagged':
        return {
          title: isEn ? 'Shift Flagged for Review' : 'Schicht markiert zur Prüfung',
          body: isEn
            ? 'A work shift requires review.'
            : 'Eine Arbeitsschicht erfordert Überprüfung.',
        };

      case 'export.completed':
        return {
          title: isEn ? 'Export Ready' : 'Export bereit',
          body: isEn
            ? 'Your requested data export is ready for download.'
            : 'Dein angeforderter Datenexport steht zum Download bereit.',
        };

      default:
        return {
          title: isEn ? 'New Notification' : 'Neue Benachrichtigung',
          body: isEn ? 'You have a new update.' : 'Du hast eine neue Mitteilung erhalten.',
        };
    }
  }
}
