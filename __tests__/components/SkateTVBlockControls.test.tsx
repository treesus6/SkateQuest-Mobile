import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { BlockSkaterButton, BlockedSkatersPanel } from '../../components/SkateTVBlockControls';

it('requires explicit block confirmation and keeps failure retryable',async()=>{
  const change=jest.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(undefined);
  const v=await render(<BlockSkaterButton targetId="peer" username="Peer" busy={false} onChange={change}/>);
  await fireEvent.press(v.getByText('Block skater'));
  await fireEvent.press(v.getByText('Cancel block'));
  expect(change).not.toHaveBeenCalled();
  await fireEvent.press(v.getByText('Block skater'));
  await fireEvent.press(v.getByText('Confirm block'));
  await waitFor(()=>expect(v.getByText(/could not be confirmed/)).toBeTruthy());
  await fireEvent.press(v.getByText('Confirm block'));
  await waitFor(()=>expect(v.getByText('Block skater')).toBeTruthy());
  expect(change).toHaveBeenCalledWith('peer',true);
});
it('unblocks from a discoverable persistent list with explicit confirmation',async()=>{
  const change=jest.fn().mockResolvedValue(undefined);
  const v=await render(<BlockedSkatersPanel rows={[{blocked_user_id:'peer',profiles:{username:'Peer'}}]} busy={false} onChange={change}/>);
  await fireEvent.press(v.getByText('Blocked skaters (1)'));
  expect(v.getByText('@Peer')).toBeTruthy();
  await fireEvent.press(v.getByText('Unblock skater'));
  await fireEvent.press(v.getByText('Confirm unblock'));
  await waitFor(()=>expect(change).toHaveBeenCalledWith('peer',false));
});
