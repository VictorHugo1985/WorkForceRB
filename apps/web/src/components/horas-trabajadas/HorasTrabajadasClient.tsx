'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useSnackbar } from '@/lib/SnackbarContext';
import {
  formatFecha,
  formatHoras,
  MESES_CORTOS,
  PERIODO_LABEL,
  PERIODOS,
  type Celda,
  type FilaColaborador,
  type Periodo,
  type ReporteHorasResponse,
  type Tramo,
} from '@/lib/horas-trabajadas-types';
import { HorasBarChart } from './HorasBarChart';
import { DetalleHorasDialog } from './DetalleHorasDialog';

type Vista = 'promedio' | 'top';
const TOP_N = 10;

interface Opcion {
  id: string;
  label: string;
  sub?: string;
}

function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Promedio por tramo sobre la base de colaboradores (activos con horas en el período). */
function promedioSerie(base: FilaColaborador[], key: 'mes' | 'semana', n: number): number[] {
  if (base.length === 0) return Array(n).fill(0);
  return Array.from({ length: n }, (_, i) => base.reduce((s, c) => s + c[key][i].horas, 0) / base.length);
}

/** Semanas (días / 7) del rango que tienen datos: desde la primera marcación registrada hasta `hasta`. */
function semanasConDatos(desde: string, hasta: string, primera: string | null): number {
  if (!primera) return 0;
  const ini = primera > desde ? primera : desde;
  if (ini > hasta) return 0;
  const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${ini}T00:00:00Z`)) / 86_400_000 + 1;
  return dias / 7;
}

/** Promedio de horas por tramo, solo con tramos completos y con datos. */
function promedioPorTramo(tramos: Tramo[], horas: number[]): number | null {
  const vals = horas.filter((_, i) => !tramos[i].sin_datos && !tramos[i].parcial);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

export function HorasTrabajadasClient({ initial }: { initial: ReporteHorasResponse }) {
  const { showError } = useSnackbar();
  const router = useRouter();

  const [data, setData] = useState(initial);
  const [periodo, setPeriodo] = useState<Periodo>(initial.periodo);
  const [loading, setLoading] = useState(false);
  const [vista, setVista] = useState<Vista>('promedio');
  const [seleccion, setSeleccion] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<Tramo | null>(null);

  const cargar = useCallback(
    async (p: Periodo) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/horas-trabajadas?periodo=${p}`);
        if (res.status === 401) {
          await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
          router.push('/login?reason=expired');
          return;
        }
        if (!res.ok) { showError('Error al cargar las horas trabajadas.'); return; }
        setData(await res.json());
      } catch {
        showError('Error de conexión.');
      } finally {
        setLoading(false);
      }
    },
    [router, showError],
  );

  const base = useMemo(() => data.colaboradores.filter((c) => c.activo && c.total_horas > 0), [data]);

  const opciones: Opcion[] = useMemo(
    () => [
      ...[...data.colaboradores]
        .sort((a, b) => `${a.apellido} ${a.nombre}`.localeCompare(`${b.apellido} ${b.nombre}`, 'es'))
        .map((c) => ({
          id: c.id,
          label: `${c.apellido}, ${c.nombre}`,
          sub: [c.cedula, c.area_nombre ?? 'Sin área', c.activo ? null : 'Inactivo'].filter(Boolean).join(' · '),
        })),
    ],
    [data.colaboradores],
  );

  const colaborador = seleccion === null ? null : data.colaboradores.find((c) => c.id === seleccion) ?? null;
  // Si cambia el período y el colaborador ya no figura, se vuelve a la vista elegida por chip.
  const esPromedio = colaborador === null;
  const esTop = esPromedio && vista === 'top';

  const elegirVista = (v: Vista) => {
    setVista(v);
    setSeleccion(null);
  };

  const promMes = useMemo(() => promedioSerie(base, 'mes', data.tramos_mes.length), [base, data.tramos_mes.length]);
  const promSemana = useMemo(
    () => promedioSerie(base, 'semana', data.tramos_semana.length),
    [base, data.tramos_semana.length],
  );

  const toCeldas = (v: number[]): Celda[] => v.map((h) => ({ horas: h, incompletos: 0 }));
  const serieMes: Celda[] = colaborador ? colaborador.mes : toCeldas(promMes);
  const serieSemana: Celda[] = colaborador ? colaborador.semana : toCeldas(promSemana);

  const totalPeriodo = colaborador
    ? colaborador.total_horas
    : base.length
      ? base.reduce((s, c) => s + c.total_horas, 0) / base.length
      : 0;
  // Horas por semana: total del período normalizado a 7 días, sobre los días con datos del rango.
  const semanasPeriodo = semanasConDatos(data.desde, data.hasta, data.primera_marcacion);
  const porSemana = (total: number) => (semanasPeriodo > 0 ? total / semanasPeriodo : null);
  const horasSemana = porSemana(totalPeriodo);
  const promMensual = promedioPorTramo(data.tramos_mes, serieMes.map((c) => c.horas));

  const serieLabel = colaborador ? `${colaborador.apellido}, ${colaborador.nombre}` : 'Promedio por colaborador';
  const valorOpcion = colaborador ? opciones.find((o) => o.id === colaborador.id) ?? null : null;

  const ranking = useMemo(
    () =>
      [...base]
        .sort((a, b) => b.total_horas - a.total_horas)
        .slice(0, TOP_N)
        .map((c) => ({ c, semanal: semanasPeriodo > 0 ? c.total_horas / semanasPeriodo : null })),
    [base, semanasPeriodo],
  );

  const etiquetaMes = (t: Tramo) => {
    const m = Number(t.key.slice(5, 7)) - 1;
    return `${MESES_CORTOS[m]}${t.key.slice(2, 4) !== data.hasta.slice(2, 4) ? ` ${t.key.slice(2, 4)}` : ''}`;
  };
  const etiquetaSemana = (t: Tramo) => `${t.desde.slice(8, 10)}/${t.desde.slice(5, 7)}`;

  return (
    <Box>
      {/* Fila 1: vistas (chips) + colaborador */}
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', mb: 1.5 }}>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {([
            ['promedio', 'Promedio horas'],
            ['top', 'Trabajadores top'],
          ] as [Vista, string][]).map(([v, label]) => {
            const activa = esPromedio && vista === v;
            return (
              <Chip
                key={v}
                label={label}
                onClick={() => elegirVista(v)}
                color={activa ? 'primary' : 'default'}
                variant={activa ? 'filled' : 'outlined'}
                sx={{ cursor: 'pointer' }}
              />
            );
          })}
        </Box>
        <Autocomplete
          size="small"
          sx={{ minWidth: 300, flex: { xs: '1 1 100%', sm: '0 1 380px' } }}
          options={opciones}
          value={valorOpcion}
          isOptionEqualToValue={(o, v) => o.id === v.id}
          getOptionLabel={(o) => o.label}
          filterOptions={(opts, { inputValue }) => {
            const q = normalizar(inputValue.trim());
            if (!q) return opts;
            return opts.filter((o) => normalizar(`${o.label} ${o.sub ?? ''}`).includes(q));
          }}
          onChange={(_, o) => setSeleccion(o ? o.id : null)}
          renderOption={(props, o) => {
            const { key, ...rest } = props as typeof props & { key: string };
            return (
              <li key={key} {...rest}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 400 }}>{o.label}</Typography>
                  {o.sub && <Typography variant="caption" color="text.secondary">{o.sub}</Typography>}
                </Box>
              </li>
            );
          }}
          renderInput={(params) => <TextField {...params} label="Colaborador" placeholder="Buscar colaborador" />}
        />
      </Box>

      {/* Fila 2: período */}
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
        {PERIODOS.map((p) => (
          <Chip
            key={p}
            label={PERIODO_LABEL[p]}
            size="small"
            disabled={loading && p !== periodo}
            onClick={() => {
              if (p !== periodo) {
                setPeriodo(p);
                cargar(p);
              }
            }}
            color={p === periodo ? 'secondary' : 'default'}
            variant={p === periodo ? 'filled' : 'outlined'}
            sx={{ cursor: 'pointer' }}
          />
        ))}
        <Typography variant="body2" color="text.secondary" sx={{ ml: 1 }}>
          Del {formatFecha(data.desde)} al {formatFecha(data.hasta)}
        </Typography>
      </Box>

      {loading && <LinearProgress sx={{ mb: 2 }} />}

      {/* Indicadores */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 2, mb: 2 }}>
        <Indicador
          destacado
          label={esPromedio ? 'Horas por semana (promedio)' : 'Horas por semana'}
          valor={horasSemana === null ? '—' : `${formatHoras(horasSemana)} h`}
          nota={`${formatHoras(semanasPeriodo)} semanas con datos`}
        />
        <Indicador
          label={esPromedio ? 'Total del período (promedio)' : 'Total del período'}
          valor={`${formatHoras(totalPeriodo)} h`}
        />
        <Indicador label="Promedio mensual" valor={promMensual === null ? '—' : `${formatHoras(promMensual)} h`} nota="meses completos" />
        {esPromedio ? (
          <Indicador label="Colaboradores considerados" valor={String(base.length)} nota="activos con marcaciones" />
        ) : (
          <Indicador
            label="Días con marcación incompleta"
            valor={String(colaborador!.total_incompletos)}
            nota={colaborador!.total_incompletos > 0 ? 'no suman horas' : undefined}
            alerta={colaborador!.total_incompletos > 0}
          />
        )}
      </Box>

      {esTop ? (
        <TopTrabajadores
          ranking={ranking}
          totalBase={base.length}
          onSelect={(id) => setSeleccion(id)}
        />
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <HorasBarChart
            titulo="Horas por semana"
            subtitulo={esPromedio ? 'Promedio por colaborador, lunes a domingo' : 'Lunes a domingo'}
            tramos={data.tramos_semana}
            valores={serieSemana}
            referencia={colaborador ? promSemana : null}
            serieLabel={serieLabel}
            etiquetaEje={etiquetaSemana}
            onBarClick={colaborador ? (i) => setDetalle(data.tramos_semana[i]) : undefined}
          />
          <HorasBarChart
            titulo="Horas por mes"
            subtitulo={esPromedio ? 'Promedio por colaborador' : undefined}
            tramos={data.tramos_mes}
            valores={serieMes}
            referencia={colaborador ? promMes : null}
            serieLabel={serieLabel}
            etiquetarValores
            etiquetaEje={etiquetaMes}
            onBarClick={
              colaborador
                ? (i) => {
                    const t = data.tramos_mes[i];
                    // El detalle admite hasta 31 días: un mes entra completo.
                    setDetalle(t);
                  }
                : undefined
            }
          />
        </Box>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        Horas calculadas solo con las marcaciones del reloj biométrico. El promedio considera a los colaboradores activos
        con al menos una marcación en el período. Las columnas claras son períodos incompletos (en curso o recortados por el rango).
        {colaborador
          ? ' Haga clic en una columna para ver el detalle diario.'
          : esTop
            ? ' Haga clic en un colaborador del ranking para ver sus horas.'
            : ' Seleccione un colaborador para ver sus horas.'}
      </Typography>

      <DetalleHorasDialog
        open={detalle !== null && colaborador !== null}
        onClose={() => setDetalle(null)}
        colaborador={colaborador}
        tramo={detalle}
      />
    </Box>
  );
}

function Indicador({
  label,
  valor,
  nota,
  alerta,
  destacado,
}: {
  label: string;
  valor: string;
  nota?: string;
  alerta?: boolean;
  destacado?: boolean;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 1.5, ...(destacado && { borderColor: 'primary.main', borderWidth: 2 }) }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{label}</Typography>
      <Typography variant="h5" sx={{ fontWeight: 600 }}>
        {alerta && <Box component="span" sx={{ color: 'warning.main', mr: 0.5 }} aria-label="Advertencia">⚠</Box>}
        {valor}
      </Typography>
      {nota && <Typography variant="caption" color="text.secondary">{nota}</Typography>}
    </Paper>
  );
}

interface FilaRanking {
  c: FilaColaborador;
  semanal: number | null;
}

function TopTrabajadores({
  ranking,
  totalBase,
  onSelect,
}: {
  ranking: FilaRanking[];
  totalBase: number;
  onSelect: (id: string) => void;
}) {
  const max = ranking[0]?.c.total_horas ?? 0; // el orden por total equivale al orden por horas/semana
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
        Trabajadores top
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
        Los {Math.min(TOP_N, totalBase)} colaboradores con más horas por semana en el período, de {totalBase} con marcaciones
      </Typography>
      {ranking.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Sin marcaciones en el período.</Typography>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {ranking.map(({ c, semanal }, i) => (
            <Box
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(c.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(c.id);
                }
              }}
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '24px 1fr 90px', sm: '28px minmax(160px, 260px) 1fr 100px 110px' },
                alignItems: 'center',
                gap: 1.5,
                px: 1,
                py: 0.75,
                borderRadius: 1,
                cursor: 'pointer',
                '&:hover, &:focus-visible': { bgcolor: 'action.hover', outline: 'none' },
              }}
            >
              <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600, textAlign: 'right' }}>
                {i + 1}
              </Typography>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
                  {c.apellido}, {c.nombre}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                  {c.area_nombre ?? 'Sin área'}
                </Typography>
              </Box>
              <Box sx={{ display: { xs: 'none', sm: 'block' }, height: 10, bgcolor: 'action.hover', borderRadius: 1 }}>
                <Box
                  sx={{
                    height: '100%',
                    width: `${max > 0 ? (c.total_horas / max) * 100 : 0}%`,
                    bgcolor: 'primary.main',
                    borderRadius: 1,
                  }}
                />
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 600, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {semanal === null ? '—' : `${formatHoras(semanal)} h/sem`}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: { xs: 'none', sm: 'block' }, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
              >
                {formatHoras(c.total_horas)} h en total
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </Paper>
  );
}
