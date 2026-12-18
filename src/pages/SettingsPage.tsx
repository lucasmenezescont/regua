import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Tags,
  Plus,
  CheckCircle2,
  Download,
  Upload,
  Sparkles,
  Pencil,
  Check,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Category, CategoryPriority, CategoryType } from '../types/database';
import { DEFAULT_CATEGORIES } from '../lib/defaultCategories';

const PRIORITY_LABELS: Record<CategoryPriority, string> = {
  critical: 'Crítica',
  essential: 'Essencial',
  important: 'Importante',
  adjustable: 'Ajustável',
  superfluous: 'Supérflua',
};

interface CategoryImportRow {
  name: string;
  type: CategoryType;
  class_name: string | null;
  priority: CategoryPriority | null;
  color: string;
  error?: string;
}

function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseCsvLines(raw: string): string[][] {
  const clean = raw.replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return [];
  const sep = lines[0].includes(';') ? ';' : ',';
  return lines.map((line) => line.split(sep).map((cell) => cell.trim()));
}

function parsePriority(raw: string): CategoryPriority | null | 'invalid' {
  const norm = normalizeText(raw);
  if (!norm) return null;
  if (norm === 'critica' || norm === 'critical') return 'critical';
  if (norm === 'essencial' || norm === 'essential') return 'essential';
  if (norm === 'importante' || norm === 'important') return 'important';
  if (norm === 'ajustavel' || norm === 'adjustable') return 'adjustable';
  if (norm === 'superflua' || norm === 'superfluous') return 'superfluous';
  return 'invalid';
}

function downloadCsvFile(filename: string, content: string) {
  const blob = new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function SettingsPage() {
  const { user } = useAuth();

  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Painel expansível CSV
  const [importOpen, setImportOpen] = useState(false);

  // Formulário Nova Categoria
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<CategoryType>('expense');
  const [catClass, setCatClass] = useState('');
  const [catPriority, setCatPriority] = useState<CategoryPriority | ''>('');
  const [catColor, setCatColor] = useState('#2dd4bf');

  // Edição de Categoria Existente
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatClass, setEditCatClass] = useState('');
  const [editCatPriority, setEditCatPriority] = useState<CategoryPriority | ''>('');
  const [editCatColor, setEditCatColor] = useState('#2dd4bf');
  const [editCatActive, setEditCatActive] = useState(true);
  const [savingCatEdit, setSavingCatEdit] = useState(false);

  // Importação CSV
  const [catPreview, setCatPreview] = useState<CategoryImportRow[]>([]);
  const [importingCat, setImportingCat] = useState(false);
  const [seedingDefaults, setSeedingDefaults] = useState(false);

  const existingClasses = Array.from(
    new Set(
      categories
        .map((c) => c.class_name?.trim())
        .filter((v): v is string => Boolean(v))
    )
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const catRes = await supabase
      .from('categories')
      .select('*')
      .order('name', { ascending: true });

    if (catRes.error) {
      setError(catRes.error.message);
    } else {
      setCategories(catRes.data ?? []);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const finalPriority = catType === 'expense' && catPriority ? catPriority : null;

    const { error: insertError } = await supabase.from('categories').insert({
      user_id: user.id,
      name: catName.trim(),
      type: catType,
      class_name: catClass.trim() || null,
      priority: finalPriority,
      color: catColor,
      is_active: true,
    });

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setCatName('');
    setCatPriority('');
    setFeedback('Categoria criada com sucesso.');
    await loadData();
  };

  const startEditingCategory = (cat: Category) => {
    setEditingCatId(cat.id);
    setEditCatName(cat.name);
    setEditCatClass(cat.class_name ?? '');
    setEditCatPriority(cat.type === 'expense' ? cat.priority ?? '' : '');
    setEditCatColor(cat.color || '#2dd4bf');
    setEditCatActive(cat.is_active);
  };

  const handleSaveEditCategory = async (cat: Category) => {
    if (!user) return;
    setError(null);
    setFeedback(null);

    const trimmedName = editCatName.trim();
    if (!trimmedName) {
      setError('O nome da categoria não pode ficar vazio.');
      return;
    }

    setSavingCatEdit(true);

    const { error: updateErr } = await supabase
      .from('categories')
      .update({
        name: trimmedName,
        class_name: editCatClass.trim() || null,
        priority: cat.type === 'expense' && editCatPriority ? editCatPriority : null,
        color: editCatColor,
        is_active: editCatActive,
      })
      .eq('id', cat.id);

    setSavingCatEdit(false);

    if (updateErr) {
      setError(updateErr.message);
      return;
    }

    setEditingCatId(null);
    setFeedback(`Categoria "${trimmedName}" atualizada.`);
    await loadData();
  };

  const handleLoadDefaultCategories = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    setSeedingDefaults(true);

    const existingKeys = new Set(
      categories.map((c) => `${normalizeText(c.name)}::${c.type}`)
    );

    const toInsert = DEFAULT_CATEGORIES.filter(
      (item) => !existingKeys.has(`${normalizeText(item.name)}::${item.type}`)
    ).map((item) => ({
      user_id: user.id,
      name: item.name,
      type: item.type,
      class_name: item.class_name,
      priority: item.type === 'expense' ? item.priority : null,
      color: item.color,
      is_active: true,
    }));

    if (toInsert.length === 0) {
      setSeedingDefaults(false);
      setFeedback('Todas as categorias padrão da Régua já estão cadastradas.');
      return;
    }

    const { error: insertError } = await supabase.from('categories').insert(toInsert);
    setSeedingDefaults(false);

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setFeedback(`${toInsert.length} categoria(s) padrão adicionada(s) com sucesso.`);
    await loadData();
  };

  const handleCategoryCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setFeedback(null);
    const text = await file.text();
    const rows = parseCsvLines(text);

    if (rows.length < 2) {
      setError('O arquivo CSV de categorias está vazio ou sem linhas de dados.');
      return;
    }

    const headerNorm = rows[0].map(normalizeText);
    const hasClassColumn = headerNorm.includes('classe') || headerNorm.includes('class');

    const parsed: CategoryImportRow[] = rows.slice(1).map((cols) => {
      const rawName = cols[0] ?? '';
      const rawType = cols[1] ?? '';
      const rawClass = hasClassColumn ? (cols[2] ?? '') : '';
      const rawPriority = hasClassColumn ? (cols[3] ?? '') : '';
      const rawColor = hasClassColumn ? (cols[4] ?? '') : (cols[2] ?? '');

      const normType = normalizeText(rawType);
      let mappedType: CategoryType | null = null;
      if (['despesa', 'expense', 'saida'].includes(normType)) mappedType = 'expense';
      else if (['receita', 'income', 'entrada'].includes(normType)) mappedType = 'income';

      const parsedPrio = parsePriority(rawPriority);
      const color = /^#[0-9a-fA-F]{6}$/.test(rawColor.trim()) ? rawColor.trim() : '#2dd4bf';

      let rowError: string | undefined;
      if (!rawName.trim()) rowError = 'Nome obrigatório';
      else if (!mappedType) rowError = `Tipo inválido ("${rawType}")`;
      else if (mappedType === 'expense' && parsedPrio === 'invalid') {
        rowError = `Prioridade inválida ("${rawPriority}")`;
      }

      return {
        name: rawName.trim(),
        type: mappedType ?? 'expense',
        class_name: rawClass.trim() || null,
        priority: mappedType === 'expense' && parsedPrio !== 'invalid' ? parsedPrio : null,
        color,
        error: rowError,
      };
    });

    setCatPreview(parsed);
  };

  const handleConfirmCategoryImport = async () => {
    if (!user) return;
    const validRows = catPreview.filter((r) => !r.error);
    if (validRows.length === 0) return;

    const existingKeys = new Set(
      categories.map((c) => `${normalizeText(c.name)}::${c.type}`)
    );

    const toInsert = validRows.filter(
      (r) => !existingKeys.has(`${normalizeText(r.name)}::${r.type}`)
    );

    if (toInsert.length === 0) {
      setCatPreview([]);
      setFeedback('Todas as categorias do arquivo já estavam cadastradas.');
      return;
    }

    setImportingCat(true);
    setError(null);

    const { error: insertErr } = await supabase.from('categories').insert(
      toInsert.map((r) => ({
        user_id: user.id,
        name: r.name,
        type: r.type,
        class_name: r.class_name,
        priority: r.type === 'expense' ? r.priority : null,
        color: r.color,
        is_active: true,
      }))
    );
    setImportingCat(false);

    if (insertErr) {
      setError(insertErr.message);
      return;
    }

    setCatPreview([]);
    setImportOpen(false);
    setFeedback(`${toInsert.length} nova(s) categoria(s) importada(s) com sucesso.`);
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">Categorias</h2>
          <p className="text-sm text-slate-400">
            Organize receitas e despesas por categoria, classe e prioridade (aplicada apenas às despesas).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            <Upload size={14} className="text-teal-300" />
            <span>Importar CSV</span>
            {importOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          <button
            type="button"
            onClick={handleLoadDefaultCategories}
            disabled={seedingDefaults}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-400/15 hover:bg-teal-400/25 border border-teal-400/40 px-4 py-2 text-xs font-semibold text-teal-200 transition cursor-pointer disabled:opacity-50"
          >
            <Sparkles size={15} className="text-teal-300" />
            <span>{seedingDefaults ? 'Carregando...' : 'Carregar categorias padrão da Régua'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-800 text-rose-300 text-sm p-3 rounded-xl">
          {error}
        </div>
      )}

      {feedback && (
        <div className="bg-teal-950/60 border border-teal-800 text-teal-300 text-sm p-3 rounded-xl flex items-center gap-2">
          <CheckCircle2 size={16} />
          <span>{feedback}</span>
        </div>
      )}

      {/* PAINEL EXPANSÍVEL CSV */}
      {importOpen && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-white font-semibold text-sm">Importar Categorias via CSV</h3>
              <p className="text-xs text-slate-400">
                Colunas: <code>nome;tipo;classe;prioridade;cor</code>
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  downloadCsvFile(
                    'modelo_categorias.csv',
                    'nome;tipo;classe;prioridade;cor\nSupermercado / Mercearia;despesa;Alimentação;essencial;#5eead4\nAssinaturas Digitais;despesa;Lazer;ajustavel;#38bdf8\nTrabalho Assalariado;receita;Serviços Prestados;;#2dd4bf'
                  )
                }
                className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                <Download size={14} />
                <span>Baixar modelo</span>
              </button>

              <label className="inline-flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg border border-slate-700 cursor-pointer">
                <Upload size={14} />
                <span>Selecionar CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCategoryCsvUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {catPreview.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="max-h-40 overflow-y-auto border border-slate-800 rounded-lg divide-y divide-slate-800 text-xs">
                {catPreview.map((row, idx) => (
                  <div key={idx} className="px-3 py-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: row.color }}
                      />
                      <span className="text-slate-200 truncate">
                        {row.name || '(Sem nome)'} ({row.type === 'income' ? 'Receita' : 'Despesa'})
                        {row.class_name ? ` • ${row.class_name}` : ''}
                        {row.priority ? ` • ${PRIORITY_LABELS[row.priority]}` : ''}
                      </span>
                    </div>
                    {row.error ? (
                      <span className="text-rose-400 shrink-0">{row.error}</span>
                    ) : (
                      <span className="text-teal-300 shrink-0">OK</span>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                disabled={importingCat || catPreview.filter((r) => !r.error).length === 0}
                onClick={handleConfirmCategoryImport}
                className="py-2 px-3.5 rounded-lg bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {importingCat ? 'Importando...' : 'Confirmar Importação de Categorias'}
              </button>
            </div>
          )}
        </div>
      )}

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
          <div className="flex items-center gap-2 text-white font-semibold">
            <Tags size={18} className="text-sky-400" />
            <h3>Nova Categoria</h3>
          </div>

          <form onSubmit={handleCreateCategory} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Nome da Categoria</label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Ex.: Supermercado, Assinaturas, Salário"
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Tipo</label>
                <select
                  value={catType}
                  onChange={(e) => {
                    const nextType = e.target.value as CategoryType;
                    setCatType(nextType);
                    if (nextType === 'income') setCatPriority('');
                  }}
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Classe (agrupamento sintético)
                </label>
                <input
                  type="text"
                  list="category-classes-list"
                  value={catClass}
                  onChange={(e) => setCatClass(e.target.value)}
                  placeholder="Ex.: Alimentação, Moradia, Lazer"
                  className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                />
                <datalist id="category-classes-list">
                  {existingClasses.map((cls) => (
                    <option key={cls} value={cls} />
                  ))}
                </datalist>
              </div>

              {catType === 'expense' && (
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Prioridade (opcional)
                  </label>
                  <select
                    value={catPriority}
                    onChange={(e) => setCatPriority(e.target.value as CategoryPriority | '')}
                    className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white"
                  >
                    <option value="">Sem prioridade</option>
                    <option value="critical">Crítica</option>
                    <option value="essential">Essencial</option>
                    <option value="important">Importante</option>
                    <option value="adjustable">Ajustável</option>
                    <option value="superfluous">Supérflua</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">Cor:</label>
              <input
                type="color"
                value={catColor}
                onChange={(e) => setCatColor(e.target.value)}
                className="h-9 w-14 rounded bg-slate-800 border border-slate-700 cursor-pointer"
              />
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold px-4 py-2 rounded-lg cursor-pointer"
            >
              <Plus size={16} />
              <span>Salvar Categoria</span>
            </button>
          </form>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-white font-semibold mb-4">
            Categorias Cadastradas ({categories.length})
          </h3>
          {loading ? (
            <p className="text-sm text-slate-400">Carregando...</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[34rem] overflow-y-auto pr-1">
              {categories.map((cat) => {
                const isEditing = editingCatId === cat.id;

                if (isEditing) {
                  return (
                    <div
                      key={cat.id}
                      className="sm:col-span-2 bg-slate-950/90 border border-teal-400/50 rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-teal-300">
                          Editando categoria ({cat.type === 'income' ? 'Receita' : 'Despesa'})
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editCatActive}
                            onChange={(e) => setEditCatActive(e.target.checked)}
                            className="rounded border-slate-600 bg-slate-800 text-teal-400"
                          />
                          <span>Ativa</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Nome</label>
                          <input
                            type="text"
                            value={editCatName}
                            onChange={(e) => setEditCatName(e.target.value)}
                            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Classe</label>
                          <input
                            type="text"
                            list="category-classes-list"
                            value={editCatClass}
                            onChange={(e) => setEditCatClass(e.target.value)}
                            placeholder="Sem classe"
                            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-end justify-between gap-2.5">
                        {cat.type === 'expense' ? (
                          <div className="flex-1 min-w-[140px]">
                            <label className="block text-[11px] text-slate-400 mb-1">
                              Prioridade
                            </label>
                            <select
                              value={editCatPriority}
                              onChange={(e) =>
                                setEditCatPriority(e.target.value as CategoryPriority | '')
                              }
                              className="w-full rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                            >
                              <option value="">Sem prioridade</option>
                              <option value="critical">Crítica</option>
                              <option value="essential">Essencial</option>
                              <option value="important">Importante</option>
                              <option value="adjustable">Ajustável</option>
                              <option value="superfluous">Supérflua</option>
                            </select>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">
                            Receitas não possuem prioridade
                          </span>
                        )}

                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={editCatColor}
                            onChange={(e) => setEditCatColor(e.target.value)}
                            className="h-8 w-10 rounded bg-slate-800 border border-slate-700 cursor-pointer"
                            title="Cor da categoria"
                          />

                          <button
                            type="button"
                            onClick={() => setEditingCatId(null)}
                            disabled={savingCatEdit}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                          >
                            <X size={13} />
                            <span>Cancelar</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleSaveEditCategory(cat)}
                            disabled={savingCatEdit}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-400 hover:bg-teal-300 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-50"
                          >
                            <Check size={13} />
                            <span>{savingCatEdit ? 'Salvando...' : 'Salvar'}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={cat.id}
                    className={`flex items-center justify-between gap-2 bg-slate-800/70 border border-slate-700/60 rounded-xl px-3 py-2.5 ${
                      cat.is_active ? '' : 'opacity-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full inline-block shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="text-sm text-white truncate">{cat.name}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 pl-5">
                        <span className="text-[11px] text-slate-400">
                          {cat.class_name || 'Sem classe'}
                        </span>
                        {cat.priority && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-700/80 text-slate-300">
                            {PRIORITY_LABELS[cat.priority]}
                          </span>
                        )}
                        {!cat.is_active && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-950/80 text-rose-300">
                            Inativa
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-xs px-2 py-0.5 rounded ${
                          cat.type === 'income'
                            ? 'bg-teal-950 text-teal-300'
                            : 'bg-rose-950 text-rose-300'
                        }`}
                      >
                        {cat.type === 'income' ? 'Receita' : 'Despesa'}
                      </span>

                      <button
                        type="button"
                        onClick={() => startEditingCategory(cat)}
                        title="Editar categoria"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-teal-300 hover:bg-slate-700/60 transition cursor-pointer"
                      >
                        <Pencil size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}