// Supabase data access. Every query runs under Row Level Security, so each user can
// only read and change their own rows. Errors are normalised into DataError.

import { isNetworkFailure } from './lib/logic.js';

export class DataError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'DataError';
    this.code = code;
    this.cause = cause;
  }
}

const DAY_COLUMNS = 'id, record_date, tasks, schedule, habit_checks, journal, mood, updated_at';
const RANGE_COLUMNS = 'record_date, tasks, schedule, habit_checks, journal, mood';

function classify(error) {
  if (isNetworkFailure(error)) return 'network';
  if (error?.code === '42501') return 'forbidden';
  if (error?.code === '23505') return 'duplicate';
  return 'server';
}

export function createRepository(client) {
  async function run(query) {
    let result;
    try {
      result = await query;
    } catch (error) {
      throw new DataError(classify(error), error?.message ?? 'Request failed', error);
    }
    if (result.error) {
      throw new DataError(classify(result.error), result.error.message, result.error);
    }
    return result.data;
  }

  return {
    async listHabits(userId) {
      const rows = await run(
        client.from('habits')
          .select('id, name, sort_order')
          .eq('user_id', userId)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true }),
      );
      return rows ?? [];
    },

    async createHabit(userId, name, sortOrder) {
      return run(
        client.from('habits')
          .insert({ user_id: userId, name, sort_order: sortOrder })
          .select('id, name, sort_order')
          .single(),
      );
    },

    async renameHabit(id, name) {
      return run(client.from('habits').update({ name }).eq('id', id).select('id, name, sort_order').single());
    },

    async deleteHabit(id) {
      await run(client.from('habits').delete().eq('id', id));
    },

    async getDay(userId, date) {
      return run(
        client.from('daily_records')
          .select(DAY_COLUMNS)
          .eq('user_id', userId)
          .eq('record_date', date)
          .maybeSingle(),
      );
    },

    async insertDay(userId, date, fields) {
      return run(
        client.from('daily_records')
          .insert({ user_id: userId, record_date: date, ...fields })
          .select(DAY_COLUMNS)
          .single(),
      );
    },

    // Optimistic concurrency: the update only applies if the row still has the
    // updated_at value this device last saw. Returns null when another device changed it.
    async updateDay(id, expectedUpdatedAt, fields) {
      const rows = await run(
        client.from('daily_records')
          .update(fields)
          .eq('id', id)
          .eq('updated_at', expectedUpdatedAt)
          .select(DAY_COLUMNS),
      );
      return rows?.[0] ?? null;
    },

    async getDaysInRange(userId, start, end) {
      const rows = await run(
        client.from('daily_records')
          .select(RANGE_COLUMNS)
          .eq('user_id', userId)
          .gte('record_date', start)
          .lte('record_date', end)
          .order('record_date', { ascending: true }),
      );
      return rows ?? [];
    },

    async getRecentDays(userId, beforeDate, limit) {
      let query = client.from('daily_records')
        .select(DAY_COLUMNS)
        .eq('user_id', userId)
        .order('record_date', { ascending: false })
        .limit(limit);
      if (beforeDate) query = query.lt('record_date', beforeDate);
      return (await run(query)) ?? [];
    },
  };
}
