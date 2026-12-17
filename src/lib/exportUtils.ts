import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FaultAnalysisResult } from '../types/grid';

export function downloadFaultEventsCsv(events: FaultAnalysisResult[], filename = 'gridsight_fault_events.csv'): void {
  const headers = [
    'Analysis ID',
    'Timestamp',
    'Feeder ID',
    'Fault Detected',
    'Fault Type',
    'Suspected Branch',
    'Estimated Distance (km)',
    'Distance Method',
    'Data Origin',
  ];

  const rows = events.map((ev) => [
    ev.analysis_id,
    ev.created_at,
    ev.feeder_id,
    ev.fault_detected ? 'YES' : 'NO',
    ev.fault_type,
    ev.suspected_branch,
    ev.estimated_distance_km !== null ? String(ev.estimated_distance_km) : 'N/A',
    ev.distance_method,
    ev.data_origin,
  ]);

  const csvContent = [headers, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportFaultReportPdf(analysis: FaultAnalysisResult): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  // Branded Red & Black Header Bar
  doc.setFillColor(17, 17, 17);
  doc.rect(0, 0, 595, 76, 'F');
  doc.setFillColor(217, 35, 50);
  doc.rect(0, 72, 595, 4, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('GridSight AI', 40, 36);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('Ethiopian Electric Utility (EEU) · Electrical Distribution Fault Diagnostic Report', 40, 54);

  doc.setTextColor(17, 17, 17);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`Analysis Reference: ${analysis.analysis_id}`, 40, 106);

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(112, 112, 112);
  doc.text(`Generated: ${new Date(analysis.created_at).toLocaleString()} · Data Origin: ${analysis.data_origin}`, 40, 122);

  autoTable(doc, {
    startY: 140,
    head: [['Parameter', 'Value', 'Classification / Note']],
    body: [
      ['Feeder ID', analysis.feeder_id, 'Distribution Network Model'],
      ['Fault Identification', analysis.fault_detected ? 'FAULT DETECTED' : 'NO FAULT', 'Symmetrical Component Screening'],
      ['Fault Type', analysis.fault_type, 'Phase Voltage Sag & Overcurrent'],
      ['Suspected Branch', analysis.suspected_branch, 'Top Ranked Branch'],
      [
        'Estimated Distance',
        analysis.estimated_distance_km !== null ? `${analysis.estimated_distance_km} km` : 'N/A',
        analysis.distance_method,
      ],
      ['Apparent Reactance (X_app)', `${analysis.electrical_evidence.apparent_reactance_ohm} Ohm`, 'Impedance Calculation'],
      ['V_rms (A / B / C)', analysis.electrical_evidence.v_rms.join(' / ') + ' V', 'Three-Phase Measurement'],
      ['I_rms (A / B / C)', analysis.electrical_evidence.i_rms.join(' / ') + ' A', 'Three-Phase Measurement'],
    ],
    headStyles: { fillColor: [17, 17, 17], textColor: [255, 255, 255], fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: [17, 17, 17] },
    alternateRowStyles: { fillColor: [247, 247, 247] },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 24;
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(17, 17, 17);
  doc.text('Candidate Fault Sections (Impedance Proximity Ranking)', 40, afterSummaryY);

  autoTable(doc, {
    startY: afterSummaryY + 10,
    head: [['Rank', 'Branch', 'From -> To', 'Dist (km)', 'Mismatch (Ohm)', 'Proximity Score']],
    body: analysis.candidates.map((c) => [
      String(c.rank),
      c.branch_id,
      `${c.from_bus} -> ${c.to_bus}`,
      String(c.distance_from_substation_km),
      String(c.impedance_mismatch_ohm),
      `${c.heuristic_score}/100`,
    ]),
    headStyles: { fillColor: [217, 35, 50], textColor: [255, 255, 255], fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
  });

  const afterCandidatesY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
  doc.setFontSize(8);
  doc.setTextColor(112, 112, 112);
  doc.text(`Note: ${analysis.ranking_score_note}`, 40, afterCandidatesY);

  doc.save(`${analysis.analysis_id}_GridSight_Report.pdf`);
}
