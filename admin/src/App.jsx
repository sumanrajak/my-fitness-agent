import { useEffect, useState } from "react";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

export default function App() {
  const [data, setData] = useState(null);
  const [activeDays, setActiveDays] = useState(7);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function fetchUsers(days = activeDays) {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/users?active_days=${days}`);
      if (!res.ok) {
        throw new Error(`Request failed (${res.status})`);
      }
      const json = await res.json();
      setData(json);
    } catch (err) {
      setError(err.message || "Failed to load admin data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchUsers(activeDays);
  }, [activeDays]);

  const users = (data?.users || []).filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (u.email || "").toLowerCase().includes(q) ||
      (u.uid || "").toLowerCase().includes(q)
    );
  });

  const summary = data?.summary || {
    total_users: 0,
    active_users: 0,
    inactive_users: 0,
    total_tokens: 0,
  };

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>Fitness Agent Admin</h1>
          <p className="subtitle">User activity, last used date, and token usage</p>
        </div>
        <div className="controls">
          <select
            value={activeDays}
            onChange={(e) => setActiveDays(Number(e.target.value))}
            aria-label="Active window"
          >
            <option value={1}>Active: Last 24h</option>
            <option value={7}>Active: Last 7 days</option>
            <option value={30}>Active: Last 30 days</option>
          </select>
          <button onClick={() => fetchUsers(activeDays)} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </header>

      {error && <div className="error">{error}</div>}

      <section className="cards">
        <div className="card">
          <div className="card-label">Total Users</div>
          <div className="card-value">{summary.total_users}</div>
        </div>
        <div className="card">
          <div className="card-label">Active Users</div>
          <div className="card-value">{summary.active_users}</div>
        </div>
        <div className="card">
          <div className="card-label">Inactive Users</div>
          <div className="card-value">{summary.inactive_users}</div>
        </div>
        <div className="card">
          <div className="card-label">Total Tokens</div>
          <div className="card-value">{summary.total_tokens.toLocaleString()}</div>
        </div>
      </section>

      <section className="table-card">
        <div className="table-toolbar">
          <strong>Users ({users.length})</strong>
          <input
            className="search-input"
            type="search"
            placeholder="Search by email or UID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {loading && !data ? (
          <div className="empty">Loading users...</div>
        ) : users.length === 0 ? (
          <div className="empty">No users found.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>UID</th>
                <th>Status</th>
                <th>Last Used</th>
                <th>Tokens Used</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.uid}>
                  <td>{user.email}</td>
                  <td className="mono">{user.uid}</td>
                  <td>
                    <span
                      className={`badge ${
                        user.is_active ? "badge-active" : "badge-inactive"
                      }`}
                    >
                      {user.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>{user.last_used_at || "Never"}</td>
                  <td>{user.token_usage.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
