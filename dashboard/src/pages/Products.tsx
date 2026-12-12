import { useCallback, useEffect, useState } from 'react';
import { api, naira } from '../api';

interface Product {
  id: string;
  name: string;
  price_naira: number;
  category: string;
  availability: string;
  stock_count: number;
  vendors: { kora_id: string; business_name: string | null } | null;
}

const AVAILABILITY = ['In Stock', 'Low Stock', 'Out of Stock'] as const;

export function Products() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ products: Product[] }>('/api/admin/products')
      .then((d) => setProducts(d.products ?? []))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function update(id: string, body: Record<string, unknown>, label: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      setNotice(`Updated ${label}.`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  }

  function editPrice(p: Product) {
    const input = window.prompt(`New price for "${p.name}" (NGN):`, String(p.price_naira));
    if (input === null) return;
    const price = Number(input.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(price) || price < 0) {
      setError('Invalid price.');
      return;
    }
    update(p.id, { priceNaira: Math.round(price) }, p.name);
  }

  function remove(p: Product) {
    if (!window.confirm(`Delete product "${p.name}"? This cannot be undone.`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    api(`/api/admin/products/${p.id}`, { method: 'DELETE' })
      .then(() => {
        setNotice(`Deleted "${p.name}".`);
        load();
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">
          <span className="title-icon">
            <i className="bi bi-box-seam" />
          </span>
          Products
        </h1>
      </div>
      <p className="page-sub">All products across every vendor</p>
      {error && (
        <p className="error-text">
          <i className="bi bi-exclamation-triangle-fill" />
          {error}
        </p>
      )}
      {notice && (
        <p className="ok-text">
          <i className="bi bi-check-circle-fill" style={{ marginRight: 6 }} />
          {notice}
        </p>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Vendor</th>
              <th>Price</th>
              <th>Category</th>
              <th>Availability</th>
              <th>Stock</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(products ?? []).map((p) => (
              <tr key={p.id}>
                <td>
                  <span className="truncate" title={p.name}>
                    {p.name}
                  </span>
                </td>
                <td className="mono muted">
                  {p.vendors ? (p.vendors.business_name ?? p.vendors.kora_id) : '—'}
                </td>
                <td>{naira.format(p.price_naira)}</td>
                <td>{p.category}</td>
                <td>
                  <select
                    value={p.availability}
                    disabled={busy}
                    onChange={(e) =>
                      update(p.id, { availability: e.target.value }, p.name)
                    }
                  >
                    {AVAILABILITY.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </td>
                <td>{p.stock_count}</td>
                <td>
                  <div className="actions">
                    <button className="btn" disabled={busy} onClick={() => editPrice(p)}>
                      <i className="bi bi-tag" />
                      Price
                    </button>
                    <button className="btn danger" disabled={busy} onClick={() => remove(p)}>
                      <i className="bi bi-trash3" />
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {products !== null && products.length === 0 && (
              <tr>
                <td colSpan={7}>
                  <div className="empty-state">
                    <i className="bi bi-box-seam" />
                    No products yet.
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
