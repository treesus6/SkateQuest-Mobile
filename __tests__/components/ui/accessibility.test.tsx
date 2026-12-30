import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import Button from '../../../components/ui/Button';
import Input from '../../../components/ui/Input';
import Dialog from '../../../components/ui/Dialog';

/**
 * Accessibility contract for the shared UI primitives.
 *
 * Complements Button/Input/Dialog.test.tsx (rendering + press behaviour);
 * this file asserts what a screen reader is told: role, label, hint, and
 * disabled/invalid state.
 *
 * Two groups:
 *  - "supported today": passes against the current components.
 *  - "requires the proposed fix": correct-behaviour tests for gaps found
 *    while writing this file. They FAIL until the minimal component fixes
 *    below are applied; land the fixes and this file together.
 *
 * Proposed minimal fixes (not applied here):
 *  1. Button (components/ui/Button.tsx): accept optional
 *     `accessibilityLabel` / `accessibilityHint` props and pass
 *     `accessibilityLabel={accessibilityLabel ?? title}` +
 *     `accessibilityHint={accessibilityHint}` to the TouchableOpacity.
 *     Today there is no label at all (name is inferred from child text on
 *     native, absent as an explicit label) and no way to set a hint.
 *  2. Input (components/ui/Input.tsx): default the field's label from the
 *     visible `label` prop — destructure `accessibilityLabel` and pass
 *     `accessibilityLabel={accessibilityLabel ?? label}` — and expose the
 *     error state with `aria-invalid={!!error}` on the TextInput. Today
 *     `label` renders as an unassociated sibling <Text>, so the field is
 *     announced by placeholder only, and `error` is visual-only.
 *  3. Modal (components/ui/Modal.tsx, used by Dialog): the icon-only close
 *     button needs `accessibilityRole="button"` +
 *     `accessibilityLabel="Close dialog"`, and the title <Text> needs
 *     `accessibilityRole="header"`. Today the close control is an
 *     unlabelled touchable and the title is plain text. (The full-screen
 *     backdrop touchables also have no role/label; consider
 *     `accessible={false}` on them so they are not focusable stops.)
 */

jest.setTimeout(30000);

jest.mock('lucide-react-native', () => ({
  X: () => null,
}));

/** Walk up from a rendered text node to the touchable that handles presses. */
function pressableProps(textNode: { parent: unknown }): Record<string, unknown> {
  let node = textNode as { parent: unknown; props?: Record<string, unknown> } | null;
  for (let depth = 0; node && depth < 6; depth += 1) {
    if (node.props?.accessibilityRole) return node.props;
    node = node.parent as typeof node;
  }
  throw new Error('No ancestor with an accessibilityRole found');
}

describe('Button accessibility (supported today)', () => {
  it('exposes role="button" and an enabled state by default', async () => {
    const { getByRole } = await render(<Button title="Save spot" onPress={jest.fn()} />);
    const button = getByRole('button');
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityState).toEqual({ disabled: false });
    expect(button).not.toBeDisabled();
  });

  it('reports disabled in accessibilityState (not just visually dimmed)', async () => {
    const { getByRole } = await render(<Button title="Save spot" disabled />);
    const button = getByRole('button');
    expect(button.props.accessibilityState).toEqual({ disabled: true });
    expect(button).toBeDisabled();
  });
});

describe('Button accessibility (requires the proposed fix)', () => {
  it('labels the button with its title by default', async () => {
    const { getByLabelText } = await render(<Button title="Save spot" onPress={jest.fn()} />);
    expect(getByLabelText('Save spot').props.accessibilityRole).toBe('button');
  });

  it('allows overriding the label and adding a hint', async () => {
    // Cast until ButtonProps gains accessibilityLabel/accessibilityHint;
    // remove the cast when fix (1) lands.
    const a11yProps = {
      accessibilityLabel: 'Delete this spot',
      accessibilityHint: 'Removes the spot for everyone. This cannot be undone.',
    } as unknown as Partial<React.ComponentProps<typeof Button>>;
    const { getByLabelText } = await render(
      <Button title="Delete" variant="danger" onPress={jest.fn()} {...a11yProps} />
    );
    const button = getByLabelText('Delete this spot');
    expect(button.props.accessibilityHint).toBe(
      'Removes the spot for everyone. This cannot be undone.'
    );
  });
});

describe('Input accessibility (supported today)', () => {
  it('passes an explicit accessibilityLabel and hint through to the field', async () => {
    const { getByLabelText } = await render(
      <Input
        label="Email"
        placeholder="you@example.com"
        accessibilityLabel="Email address"
        accessibilityHint="Used only for sign-in"
      />
    );
    const field = getByLabelText('Email address');
    expect(field.props.accessibilityHint).toBe('Used only for sign-in');
  });

  it('passes editable={false} through so the field is not focusable/editable', async () => {
    const { getByPlaceholderText } = await render(
      <Input label="Username" placeholder="skater123" editable={false} />
    );
    expect(getByPlaceholderText('skater123').props.editable).toBe(false);
  });
});

describe('Input accessibility (requires the proposed fix)', () => {
  it('associates the visible label with the field', async () => {
    const { getByLabelText } = await render(
      <Input label="Email" placeholder="you@example.com" />
    );
    // The placeholder must not be the field's only announced name.
    expect(getByLabelText('Email').props.placeholder).toBe('you@example.com');
  });

  it('exposes the error state to assistive tech, not just red text', async () => {
    const { getByPlaceholderText } = await render(
      <Input label="Email" placeholder="you@example.com" error="Enter a valid email" />
    );
    expect(getByPlaceholderText('you@example.com').props['aria-invalid']).toBe(true);
  });

  it('does not mark a valid field invalid', async () => {
    const { getByPlaceholderText } = await render(
      <Input label="Email" placeholder="you@example.com" />
    );
    expect(getByPlaceholderText('you@example.com').props['aria-invalid']).toBeFalsy();
  });
});

describe('Dialog accessibility (supported today)', () => {
  it('confirm and cancel are real buttons', async () => {
    const { getByText } = await render(
      <Dialog
        visible
        onClose={jest.fn()}
        title="Delete spot?"
        message="This cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Keep it"
        onConfirm={jest.fn()}
      />
    );
    expect(pressableProps(getByText('Delete')).accessibilityRole).toBe('button');
    expect(pressableProps(getByText('Keep it')).accessibilityRole).toBe('button');
    expect(pressableProps(getByText('Delete')).accessibilityState).toEqual({
      disabled: false,
    });
  });

  it('single-action dialog button is a real button and closes on press', async () => {
    const onClose = jest.fn();
    const { getByText } = await render(
      <Dialog visible onClose={onClose} title="Saved" message="Spot saved." />
    );
    expect(pressableProps(getByText('OK')).accessibilityRole).toBe('button');
    await fireEvent.press(getByText('OK'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Dialog accessibility (requires the proposed fix)', () => {
  it('the icon-only close button has a label and button role', async () => {
    const onClose = jest.fn();
    const { getByLabelText } = await render(
      <Dialog visible onClose={onClose} title="Saved" message="Spot saved." />
    );
    const close = getByLabelText('Close dialog');
    expect(close.props.accessibilityRole).toBe('button');
    await fireEvent.press(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the dialog title is announced as a header', async () => {
    const { getByRole, getByText } = await render(
      <Dialog visible onClose={jest.fn()} title="Delete spot?" message="Sure?" />
    );
    expect(getByRole('header')).toBeTruthy();
    expect(getByText('Delete spot?').props.accessibilityRole).toBe('header');
  });
});
