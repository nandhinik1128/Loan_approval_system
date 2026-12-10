import { useCallback, useEffect, useState } from 'react';
import client from '../api/client.js';

// Shared queue/selection state for the Admin and Financier workbenches.
export default function useStaffApplications() {
  const [applications, setApplications] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [selected, setSelected] = useState(null);

  const loadList = useCallback(async () => {
    const response = await client.get('/applications');
    const list = response.data.applications || [];
    setApplications(list);
    return list;
  }, []);

  const loadSelected = useCallback(async (id) => {
    if (!id) return;
    setSelected((await client.get(`/applications/${id}`)).data.application);
  }, []);

  useEffect(() => { loadList().then((list) => { if (list[0]) setSelectedId((current) => current || list[0].id); }).catch(() => {}); }, [loadList]);
  useEffect(() => { loadSelected(selectedId).catch(() => {}); }, [selectedId, loadSelected]);

  const refresh = useCallback(async () => { await loadList(); await loadSelected(selectedId); }, [loadList, loadSelected, selectedId]);
  return { applications, selectedId, setSelectedId, selected, refresh };
}

export async function openDocument(applicationId, document) {
  const response = await client.get(`/applications/${applicationId}/documents/${document.id}/file`, { responseType: 'blob' });
  const url = window.URL.createObjectURL(response.data);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
}
