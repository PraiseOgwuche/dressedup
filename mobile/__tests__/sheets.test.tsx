import React, { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { PostCommentsModal } from '../components/feed/PostCommentsModal';
import { ShopOutfitPreviewModal } from '../components/shop/ShopOutfitPreviewModal';
import { nextTrip } from '../components/trips/TripTeaser';
import { DateRangePicker, daysInRange } from '../components/ui/DateRangePicker';
import { socialAPI } from '../services/api';

jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ push: jest.fn() }) }));

jest.mock('../services/api', () => ({
  tripsAPI: {},
  socialAPI: {
    listComments: jest.fn(),
    addComment: jest.fn(),
    deleteComment: jest.fn(),
    report: jest.fn(),
    blockUser: jest.fn(),
  },
}));

const social = socialAPI as jest.Mocked<typeof socialAPI>;
const comment = (id: number, extra = {}) => ({
  id, post_id: 7, user_id: 2, user_name: 'Ada', body: `Comment ${id}`, is_mine: false,
  created_at: new Date().toISOString(), ...extra,
});

/** Behaves like the feed: a new count makes a new post object. */
function Host() {
  const [post, setPost] = useState<any>({ id: 7, user_id: 1, user_name: 'Me', comments_count: 0 });
  const onChange = useCallback(
    (_: number, count: number) => setPost((p: any) => ({ ...p, comments_count: count })),
    [],
  );
  return <PostCommentsModal visible post={post} onClose={jest.fn()} onCommentsChange={onChange} />;
}

describe('comments', () => {
  beforeEach(() => jest.clearAllMocks());

  it('loads once and keeps what is being typed', async () => {
    social.listComments.mockResolvedValue([comment(1)] as any);
    const ui = render(<Host />);
    await waitFor(() => ui.getByText('Comment 1'));
    fireEvent.changeText(ui.getByPlaceholderText('Add a comment…'), 'Love this');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(social.listComments).toHaveBeenCalledTimes(1);
    expect(ui.getByDisplayValue('Love this')).toBeTruthy();

    social.addComment.mockResolvedValue(comment(2, { is_mine: true, body: 'Love this' }) as any);
    fireEvent.press(ui.getByText('Post'));
    await waitFor(() => ui.getByText('Love this'));
    expect(social.listComments).toHaveBeenCalledTimes(1);
  });

  it('removes a comment once it is reported', async () => {
    social.listComments.mockResolvedValue([comment(1)] as any);
    social.report.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const press = (label: string) => alert.mock.calls.at(-1)![2]!.find((b) => b.text === label)!.onPress!();

    const ui = render(<Host />);
    await waitFor(() => ui.getByText('Comment 1'));
    fireEvent.press(ui.getByLabelText('Comment options'));
    press('Report comment');
    await act(async () => {
      await press('Harassment');
    });
    expect(social.report).toHaveBeenCalledWith('comment', 1, 'harassment');
    expect(ui.queryByText('Comment 1')).toBeNull();
    alert.mockRestore();
  });
});

describe('trip dates', () => {
  function Picker() {
    const [range, setRange] = useState(['2030-03-10', '2030-03-10']);
    return <DateRangePicker start={range[0]} end={range[1]} onChange={(a, b) => setRange([a, b])} />;
  }

  it('picks a first and last day', () => {
    const ui = render(<Picker />);
    fireEvent.press(ui.getByText('12'));
    fireEvent.press(ui.getByText('15'));
    expect(ui.getByText(/4 days/)).toBeTruthy();
    // A tap after the range is complete starts again.
    fireEvent.press(ui.getByText('20'));
    expect(ui.getByText(/now tap your last day/)).toBeTruthy();
    // Tapping earlier than the start moves the start.
    fireEvent.press(ui.getByText('18'));
    fireEvent.press(ui.getByText('19'));
    expect(ui.getByText(/2 days/)).toBeTruthy();
  });

  it('counts across a clock change', () => {
    expect(daysInRange('2030-03-01', '2030-03-31')).toBe(31);
    expect(daysInRange('2030-10-20', '2030-11-10')).toBe(22);
  });
});

describe('nextTrip', () => {
  const trip = (id: number, start?: string, end?: string, done = false) =>
    ({ id, destination: `T${id}`, days: 2, start_date: start, end_date: end, is_completed: done }) as any;

  it('prefers the soonest trip still ahead', () => {
    const plans = [
      trip(1, '2099-05-01', '2099-05-03'),
      trip(2, '2098-01-01', '2098-01-03'),
      trip(3, '2001-01-01', '2001-01-03'),
      trip(4, '2097-01-01', '2097-01-03', true),
    ];
    expect(nextTrip(plans)?.id).toBe(2);
  });

  it('never shows a finished or past trip', () => {
    expect(nextTrip([trip(3, '2001-01-01', '2001-01-03'), trip(4, undefined, undefined, true)])).toBeNull();
  });
});

describe('shop preview', () => {
  const look = (name: string) => ({
    score: 0.9,
    top: { id: 1, name, category: 'top', is_shop_pick: true },
    bottom: { id: 2, name: 'Jeans', category: 'bottom', is_shop_pick: false },
    shoes: { id: 3, name: 'Boots', category: 'footwear', is_shop_pick: false },
  });
  const product = (id: string, looks: any[]) =>
    ({ id, brand: 'B', name: id, outfit_count: looks.length, sample_outfits: looks }) as any;

  it('starts at the first look for each product', () => {
    const first = product('one', [look('A1'), look('A2'), look('A3')]);
    const ui = render(<ShopOutfitPreviewModal product={first} visible onClose={jest.fn()} />);
    fireEvent.press(ui.getByLabelText('Look 3'));
    expect(ui.getByText('A3')).toBeTruthy();
    ui.rerender(<ShopOutfitPreviewModal product={product('two', [look('B1')])} visible onClose={jest.fn()} />);
    expect(ui.getByText('B1')).toBeTruthy();
  });
});
