export interface CsvColumnSummary {
  name: string;
  type: 'number' | 'text';
  nonEmptyCount: number;
  min?: number;
  max?: number;
  mean?: number;
  sum?: number;
}

export interface ParsedCsvData {
  headers: string[];
  rows: string[][];
  rowCount: number;
  columns: CsvColumnSummary[];
  numericSeries: {
    labelColumn: string;
    valueColumn: string;
    points: { label: string; value: number }[];
  } | null;
}

export function parseCsvLine(line: string, delimiter = ','): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvText(rawText: string, maxRows = 500): ParsedCsvData {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    return { headers: [], rows: [], rowCount: 0, columns: [], numericSeries: null };
  }

  const rawLines = normalized.split('\n').filter((line) => line.trim().length > 0);
  if (rawLines.length === 0) {
    return { headers: [], rows: [], rowCount: 0, columns: [], numericSeries: null };
  }

  const firstLine = rawLines[0];
  const delimiter =
    firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';

  const headers = parseCsvLine(firstLine, delimiter).map((h, idx) => h || `Column ${idx + 1}`);
  const dataLines = rawLines.slice(1, maxRows + 1);
  const rows = dataLines.map((line) => {
    const parsed = parseCsvLine(line, delimiter);
    while (parsed.length < headers.length) parsed.push('');
    return parsed.slice(0, headers.length);
  });

  const columns: CsvColumnSummary[] = headers.map((name, colIdx) => {
    const values = rows.map((r) => r[colIdx] ?? '').filter((v) => v !== '');
    const numericValues = values
      .map((v) => Number(v.replace(/[$,%]/g, '')))
      .filter((n) => Number.isFinite(n));

    const isNumeric = values.length > 0 && numericValues.length >= Math.ceil(values.length * 0.8);

    if (isNumeric && numericValues.length > 0) {
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      for (const n of numericValues) {
        if (n < min) min = n;
        if (n > max) max = n;
        sum += n;
      }
      return {
        name,
        type: 'number',
        nonEmptyCount: values.length,
        min,
        max,
        sum: Number(sum.toFixed(2)),
        mean: Number((sum / numericValues.length).toFixed(2)),
      };
    }

    return {
      name,
      type: 'text',
      nonEmptyCount: values.length,
    };
  });

  const firstTextColIdx = columns.findIndex((c) => c.type === 'text');
  const firstNumColIdx = columns.findIndex((c) => c.type === 'number');
  let numericSeries: ParsedCsvData['numericSeries'] = null;

  if (firstNumColIdx !== -1 && rows.length > 0) {
    const labelIdx = firstTextColIdx !== -1 ? firstTextColIdx : 0;
    const points = rows
      .slice(0, 20)
      .map((row, idx) => {
        const rawNum = Number((row[firstNumColIdx] ?? '').replace(/[$,%]/g, ''));
        return {
          label: firstTextColIdx !== -1 ? row[labelIdx] || `Row ${idx + 1}` : `Row ${idx + 1}`,
          value: Number.isFinite(rawNum) ? rawNum : 0,
        };
      });
    numericSeries = {
      labelColumn: headers[labelIdx],
      valueColumn: headers[firstNumColIdx],
      points,
    };
  }

  return {
    headers,
    rows,
    rowCount: rows.length,
    columns,
    numericSeries,
  };
}
