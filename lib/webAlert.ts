import { Alert, Platform } from 'react-native';

/**
 * react-native-web ships Alert as a no-op (`static alert() {}`), so every
 * Alert.alert call in the app silently did nothing on web: error and success
 * messages never showed, and confirmation buttons (sign out, delete account,
 * leave crew, remove member, reject content, ...) never fired their onPress,
 * which made those actions dead on web/PWA while working on Android.
 *
 * installWebAlert() replaces Alert.alert on web only with a real
 * implementation backed by the browser dialogs, so the existing call sites
 * behave the same on both platforms:
 * - 0 or 1 button: window.alert, then that button's onPress runs.
 * - 2 buttons: window.confirm; OK runs the non-cancel button, Cancel runs
 *   the cancel-styled button (or the first button when none is styled).
 * - 3+ buttons: window.prompt with a numbered list; an invalid/empty answer
 *   runs the cancel-styled button if there is one.
 *
 * Native is untouched: installWebAlert is a no-op off web.
 */

export interface WebAlertButton {
  text?: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
}

export interface WebAlertHost {
  alert: (message: string) => void;
  confirm: (message: string) => boolean;
  prompt: (message: string) => string | null;
}

function formatMessage(title: string, message?: string): string {
  return message ? `${title}\n\n${message}` : title;
}

export function showWebAlert(
  host: WebAlertHost,
  title: string,
  message?: string,
  buttons?: WebAlertButton[]
): void {
  const list = buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }];

  if (list.length === 1) {
    host.alert(formatMessage(title, message));
    list[0].onPress?.();
    return;
  }

  if (list.length === 2) {
    const cancelButton = list.find(button => button.style === 'cancel') ?? list[0];
    const confirmButton = list.find(button => button !== cancelButton) ?? list[1];
    const promptText =
      `${formatMessage(title, message)}\n\n` +
      `OK: ${confirmButton.text ?? 'OK'}\nCancel: ${cancelButton.text ?? 'Cancel'}`;
    if (host.confirm(promptText)) {
      confirmButton.onPress?.();
    } else {
      cancelButton.onPress?.();
    }
    return;
  }

  const choices = list
    .map((button, index) => `${index + 1}. ${button.text ?? `Option ${index + 1}`}`)
    .join('\n');
  const answer = host.prompt(
    `${formatMessage(title, message)}\n\n${choices}\n\nType the number of your choice:`
  );
  const picked = answer === null ? NaN : Number.parseInt(answer.trim(), 10);
  if (Number.isInteger(picked) && picked >= 1 && picked <= list.length) {
    list[picked - 1].onPress?.();
    return;
  }
  list.find(button => button.style === 'cancel')?.onPress?.();
}

let installed = false;

export function installWebAlert(): void {
  if (installed || Platform.OS !== 'web' || typeof window === 'undefined') return;
  installed = true;
  Alert.alert = ((title: string, message?: string, buttons?: WebAlertButton[]) => {
    showWebAlert(
      {
        alert: text => window.alert(text),
        confirm: text => window.confirm(text),
        prompt: text => window.prompt(text),
      },
      title,
      message,
      buttons
    );
  }) as typeof Alert.alert;
}
