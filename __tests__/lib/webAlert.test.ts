import { showWebAlert, WebAlertHost } from '../../lib/webAlert';

function makeHost(overrides: Partial<WebAlertHost> = {}) {
  const host: WebAlertHost = {
    alert: jest.fn(),
    confirm: jest.fn(() => true),
    prompt: jest.fn(() => null),
    ...overrides,
  };
  return host;
}

describe('showWebAlert (web replacement for react-native-web no-op Alert)', () => {
  it('shows title and message with no buttons', () => {
    const host = makeHost();
    showWebAlert(host, 'Saved', 'Your spot was saved.');
    expect(host.alert).toHaveBeenCalledWith('Saved\n\nYour spot was saved.');
    expect(host.confirm).not.toHaveBeenCalled();
  });

  it('runs the single button onPress after alerting (success navigation)', () => {
    const host = makeHost();
    const onPress = jest.fn();
    showWebAlert(host, 'Success', 'Done', [{ text: 'OK', onPress }]);
    expect(host.alert).toHaveBeenCalled();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('runs the destructive button when the user confirms', () => {
    const host = makeHost({ confirm: jest.fn(() => true) });
    const signOut = jest.fn();
    const cancel = jest.fn();
    showWebAlert(host, 'Sign Out', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel', onPress: cancel },
      { text: 'Sign Out', style: 'destructive', onPress: signOut },
    ]);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('runs the cancel button when the user dismisses the confirm', () => {
    const host = makeHost({ confirm: jest.fn(() => false) });
    const signOut = jest.fn();
    const cancel = jest.fn();
    showWebAlert(host, 'Sign Out', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel', onPress: cancel },
      { text: 'Sign Out', style: 'destructive', onPress: signOut },
    ]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(signOut).not.toHaveBeenCalled();
  });

  it('treats the first button as cancel when none is styled cancel', () => {
    const host = makeHost({ confirm: jest.fn(() => false) });
    const later = jest.fn();
    const reload = jest.fn();
    showWebAlert(host, 'Update Available', 'Reload now?', [
      { text: 'Later', onPress: later },
      { text: 'Reload', onPress: reload },
    ]);
    expect(later).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it('supports three choices via prompt (resume session)', () => {
    const host = makeHost({ prompt: jest.fn(() => '2') });
    const resume = jest.fn();
    const finish = jest.fn();
    const notNow = jest.fn();
    showWebAlert(host, 'Resume your session?', 'In progress', [
      { text: 'Resume', onPress: resume },
      { text: 'Finish it', onPress: finish },
      { text: 'Not now', style: 'cancel', onPress: notNow },
    ]);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
    expect(notNow).not.toHaveBeenCalled();
  });

  it('falls back to the cancel button on an invalid prompt answer', () => {
    const host = makeHost({ prompt: jest.fn(() => 'banana') });
    const resume = jest.fn();
    const notNow = jest.fn();
    showWebAlert(host, 'Resume your session?', undefined, [
      { text: 'Resume', onPress: resume },
      { text: 'Finish it' },
      { text: 'Not now', style: 'cancel', onPress: notNow },
    ]);
    expect(notNow).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
  });
});
