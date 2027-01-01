import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import ShopsScreen from '../../screens/ShopsScreen';

const mockRefetch = jest.fn();
const mockResult = {
  loading: false, error: null as string | null, refetch: mockRefetch,
  data: [
    { id: 'a', name: 'Test North', address: 'One Road', verified: true, phone: '5550100' },
    { id: 'b', name: 'Test South', address: 'Two Street', verified: true, website: 'example.test' },
    { id: 'c', name: 'Unverified fixture', address: 'Three Road', verified: false },
  ],
};
jest.mock('../../hooks/useSupabaseQuery', () => ({ useSupabaseQuery: () => mockResult }));
jest.mock('../../lib/shopsService', () => ({ shopsService: {} }));

it('excludes unverified cached records and combines search with contact filters', async () => {
  const view = await render(<ShopsScreen />);
  expect(view.queryByText('Unverified fixture')).toBeNull();
  await fireEvent.changeText(view.getByLabelText('Search shops'), '  TWO  ');
  expect(view.getByText('Test South')).toBeTruthy();
  expect(view.queryByText('Test North')).toBeNull();
  await fireEvent.press(view.getByText('Has phone'));
  expect(view.getByText('No matching shops')).toBeTruthy();
});

it('offers retry when the directory fails instead of claiming there are no shops', async () => {
  mockResult.error = 'offline';
  mockResult.data = [];
  const view = await render(<ShopsScreen />);
  expect(view.queryByText('No shops found')).toBeNull();
  await fireEvent.press(view.getByText('Retry directory'));
  expect(mockRefetch).toHaveBeenCalled();
});
