// Excel template for bulk upload: same column headings as the department's Google Form export,
// two sample rows, and an Instructions sheet listing every accepted value.
import { buildXlsx } from './xlsxWriter.js'
import { verhoeffAppend } from './validate.js'

const HEAD = [
  'Timestamp',
  'महिला का पूरा नाम (Name of Woman)',
  "पिता / पति का नाम (Father's / Husband's Name)",
  'मोबाइल नंबर / Contact Number',
  'महिला श्रेणी, जिससे संबंधित है /  Category to which the woman belongs',
  'यदि महिला अथवा उसका पति दिव्यांग हैं, तो विकलांगता का प्रकार /  If the woman or her husband is a person with a disability, specify the type of disability.',
  'विकलांगता का प्रतिशत / Percentage of Disability',
  'गाँव का नाम / Name of Village',
  'डाकघर / Post Office',
  'आंगनवाड़ी केंद्र का नाम (Name of Anganwadi Centre)',
  'ग्राम पंचायत / शहरी निकाय का नाम (Gram Panchayat / Urban Body)',
  'जिला (District)',
  'विधानसभा निर्वाचन क्षेत्र (Assembly Constituency)',
  'बाल विकास परियोजना अधिकारी (सीडीपीओ) का विकास खंड (CDPO Block)',
  'सभी स्रोतों से प्राप्त कुल वार्षिक आय – Total Annual Income from All Sources',
  '0-18 वर्ष की आयु वर्ग में आने वाली पुत्रियों की संख्या',
  '18-45 वर्ष की आयु वर्ग में आने वाली अविवाहित पुत्रियों की संख्या',
  '0-18 वर्ष की आयु वर्ग में आने वाले पुत्रों की संख्या',
  '18-27 वर्ष की आयु वर्ग में आने वाले अविवाहित पुत्रों की संख्या',
  'वर्ग, जिससे महिला सम्बंधित है / Category to which the Woman Belongs',
  'महिला  का आधार नंबर (Aadhaar Number of the Woman)',
  'क्या महिला BPL परिवार से संबंधित है /  Does the woman belong to a BPL (Below Poverty Line) family'
]
const serial = 46000 + 330.5 // an Excel date-time serial (Dec 2026)
const sample = (n, name, cat, soc, bpl, dis, pct, dist, con, blk, income) => [serial + n / 24, name, 'Sample Husband', '9876543210', cat, dis, pct, 'Sample Village', 'Sample PO', 'AWC Sample 1', 'Sample GP', dist, con, blk, income, '0 - अथवा कोई नहीं', '1', '0 - अथवा कोई नहीं', '0 - अथवा कोई नहीं', soc, verhoeffAppend(n === 1 ? '23456789012' : '34567890123'), bpl]

export function templateXlsx() {
  const data = [
    HEAD,
    sample(1, 'Sample Woman One (delete this row)', 'Widow (विधवा)', 'सामान्य वर्ग / (General)', 'नहीं (No)', '', '', 'Mandi', 'Mandi', 'Mandi Sadar', '₹1 लाख तक'),
    sample(2, 'Sample Woman Two (delete this row)', 'Specially-Abled Woman (Self) / स्वयं दिव्यांग महिला', 'अनुसूचित जाति / (Scheduled Caste – SC)', 'हाँ (Yes)', 'Locomotor Disability', '40% to 60%', 'Kangra', 'Kangra', 'Kangra', '₹2 लाख तक')
  ]
  const help = [
    ['Column', 'Required?', 'Accepted values / format'],
    ['Timestamp', 'Optional', 'Date and time of the original entry (Excel date-time). Blank = import date.'],
    ['Name of Woman', 'Required', 'Full name. A blank name is imported as “(Name not provided)” and flagged.'],
    ["Father's / Husband's Name", 'Optional', 'Text'],
    ['Contact Number', 'Required', '10 digits starting 6–9. Invalid numbers are imported but flagged. Format the column as Text or Number – no spaces.'],
    ['Category to which the woman belongs (महिला श्रेणी)', 'Required', 'Must START with one of:  Widow  |  Specially-Abled Woman (Self)  |  Abandoned / Single Woman  |  In case husband is specially-abled  |  Divorcee  |  Destitute'],
    ['Type of disability', 'Optional', 'Free text (e.g. Locomotor, Visual, Hearing, Speech, Intellectual, Multiple). Blank / “No” = no disability.'],
    ['Percentage of Disability', 'Optional', '10% to 20%  |  20% to 40%  |  40% to 60%  |  60% to 80%  |  80% to 100%'],
    ['Village, Post Office, Anganwadi Centre, Gram Panchayat', 'Optional', 'Text'],
    ['District', 'Required', 'One of the 12 districts: Bilaspur, Chamba, Hamirpur, Kangra, Kinnaur, Kullu, Lahaul & Spiti, Mandi, Shimla, Sirmaur, Solan, Una (English or Hindi; common misspellings are corrected). If unusable, the district is inferred from the constituency / block, otherwise “Unclassified (verify)”.'],
    ['Assembly Constituency, CDPO Block', 'Required', 'Name as in Master Data. Names not found are kept under “Other / Unmapped” and listed in the import preview.'],
    ['Total Annual Income', 'Required', '₹1 लाख तक   or   ₹2 लाख तक   (up to ₹1 lakh / up to ₹2 lakh)'],
    ['Daughters 0–18, unmarried daughters 18–45, sons 0–18, unmarried sons 18–27', 'Optional', '0 - अथवा कोई नहीं  |  1  |  2  |  3 - अथवा उससे अधिक   (a plain 0, 1, 2 or 3 also works; 3 = three or more)'],
    ['Category (वर्ग) – social category', 'Required', 'सामान्य वर्ग / (General)  |  अनुसूचित जाति / (Scheduled Caste – SC)  |  अनुसूचित जनजाति / (Scheduled Tribe – ST)  |  Other Backward Class (OBC)'],
    ['Aadhaar Number', 'Recommended', '12 digits, not starting with 0 or 1. Wrong length / failed checksum / missing are imported but flagged. The same Aadhaar twice → later rows flagged as suspected duplicates.'],
    ['BPL family', 'Optional', 'हाँ (Yes)   or   नहीं (No)'],
    [],
    ['Notes', '', 'Keep the sheet name “Form Responses 1” and the header row exactly as is. Delete the two sample rows before uploading. Each row becomes record GF-<Excel row number>; uploading the same file again never creates duplicates.']
  ]
  return buildXlsx([
    { name: 'Form Responses 1', rows: data, widths: [18, 28, 22, 16, 34, 30, 16, 16, 14, 18, 18, 14, 20, 22, 22, 18, 18, 18, 18, 30, 18, 22] },
    { name: 'Instructions', rows: help, widths: [44, 14, 120] }
  ])
}
