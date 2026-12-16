/**
 * Curated Demo Responses for Adhikaar.AI Zero-Config Showcase Mode.
 * Ensures the platform operates flawlessly during investor pitches, hackathons,
 * and offline environments with verified statutory references and landmark precedents.
 */

export interface DemoAnswer {
  title: string;
  content: string;
  sources: {
    id: number;
    title: string;
    citation: string;
    officialUrl: string;
    section: string | null;
    sourceAsOf: string | null;
  }[];
}

export const DEMO_RESPONSES: Record<string, DemoAnswer> = {
  fir_refusal: {
    title: "Remedies Against Police FIR Refusal (Section 173(4) BNSS)",
    content: `## Remedies When Police Refuse to Register an FIR

Under Indian criminal jurisprudence, registration of an FIR for a cognizable offense (such as motor vehicle theft under Section 303(2) BNS) is **strictly mandatory**. As held by the 5-Judge Constitution Bench of the Supreme Court in ***Lalita Kumari v. Govt. of U.P. (2014) 2 SCC 1***, police officers have no discretion to conduct a preliminary inquiry when information clearly discloses a cognizable offense.

---

### Step-by-Step Legal Remedies Under BNSS, 2023

#### 1. Written Representation to the Superintendent of Police (SP / DCP)
* **Provision:** **Section 173(4) of the Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)** *(formerly Section 154(3) CrPC)*.
* **Action:** Send your detailed complaint in writing by registered post or speed post to the Superintendent of Police or Deputy Commissioner of Police.
* **Legal Mandate:** If satisfied that a cognizable offense is disclosed, the SP must either investigate the case personally or direct a subordinate officer to register the FIR and investigate.

#### 2. Application Before the Judicial Magistrate
* **Provision:** **Section 175(3) BNSS, 2023** *(formerly Section 156(3) CrPC)*.
* **Action:** If the SP fails to act within a reasonable time, you can file a formal application before the Jurisdictional Judicial Magistrate supported by an affidavit.
* **Court Power:** The Magistrate can order the police station to register the FIR immediately and submit periodic investigation progress reports.

#### 3. State e-FIR Citizen Portals
* For vehicle theft and lost property, most State Police Directorates (e.g. Delhi, Maharashtra, Uttar Pradesh) offer online **e-FIR services** which bypass physical station desk refusal.

---

### Draft Letter to the Superintendent of Police (Section 173(4) BNSS)

\`\`\`text
To,
The Superintendent of Police / DCP,
[District Name], [State]

Subject: Written Complaint under Section 173(4) BNSS for Registration of FIR regarding Theft of Motor Vehicle.

Respected Sir/Madam,
1. I am a resident of [Address], contact: [Phone Number].
2. On [Date] at approximately [Time], my vehicle [Make, Model, Registration No., Chassis No.] was stolen from [Exact Location].
3. I approached the Station House Officer (SHO) at Police Station [Station Name] on [Date] to lodge an FIR. However, the station duty officer refused to register my statutory FIR.
4. As held by the Supreme Court in Lalita Kumari v. Govt. of U.P., registration of an FIR for a cognizable offense is mandatory.

Prayer:
It is respectfully prayed that this complaint be treated under Section 173(4) BNSS, directions be issued for registration of the FIR, and recovery proceedings initiated.

Yours faithfully,
[Your Name]
Date: [DD/MM/YYYY]
\`\`\`

---
*Adhikaar.AI provides judicial intelligence based on Indian law. For formal court filings under Section 175(3) BNSS, consult a licensed advocate.*`,
    sources: [
      {
        id: 1,
        title: "Bharatiya Nagarik Suraksha Sanhita, 2023",
        citation: "Act No. 46 of 2023",
        officialUrl: "https://www.indiacode.nic.in",
        section: "Section 173(4) (Procedure on Information in Cognizable Cases)",
        sourceAsOf: "2024-07-01",
      },
      {
        id: 2,
        title: "Lalita Kumari v. Government of Uttar Pradesh",
        citation: "(2014) 2 SCC 1",
        officialUrl: "https://indiankanoon.org/doc/102852623/",
        section: "Supreme Court of India (Constitution Bench)",
        sourceAsOf: "2014-11-12",
      },
    ],
  },

  arrest_rights: {
    title: "Legal Protections Against Warrantless Arrest & Custody Rights",
    content: `## Protections Against Warrantless Police Arrest

Article 21 and Article 22 of the Constitution of India establish strict procedural boundaries to prevent arbitrary police detention. In addition to statutory safeguards under the **Bharatiya Nagarik Suraksha Sanhita (BNSS), 2023**, the Supreme Court has laid down binding constitutional directives.

---

### Key Safeguards & Statutory Mandates

#### 1. Mandatory Notice of Appearance for Offenses Up to 7 Years
* **Provision:** **Section 35 of the BNSS, 2023** *(formerly Section 41A CrPC)*.
* **Binding Precedent:** In ***Arnesh Kumar v. State of Bihar (2014) 8 SCC 273***, the Supreme Court held that for offenses punishable with imprisonment up to 7 years, police **shall not automatically arrest** the accused upon FIR registration.
* **Rule:** Police must first serve a written **Notice of Appearance** giving at least 14 days. As long as the accused cooperates with the investigation, arrest cannot be made without prior written judicial justification.

#### 2. Non-Negotiable Arrest Procedures (D.K. Basu Guidelines)
Under ***D.K. Basu v. State of West Bengal (1997) 1 SCC 416***, the following 11 safeguards are enforceable under contempt of court:
1. **Visible Identification:** Arresting officers must wear clear identification badges with names and designations.
2. **Arrest Memo:** An Arrest Memo must be prepared at the exact time of arrest, recording date and time, and attested by at least one independent witness or family member.
3. **Right to Inform:** The detainee has the constitutional right to have one friend or relative notified of their arrest and location within 8 to 12 hours.
4. **Medical Examination:** A qualified medical doctor must examine the arrested person at the time of arrest and re-examine every 48 hours during police custody.
5. **24-Hour Magisterial Production:** The person must be produced before the nearest Judicial Magistrate within **24 hours** of arrest excluding journey time (Article 22(2) & Section 58 BNSS).

---

### What to Do If Threatened with Unlawful Arrest:
1. Request the officer's name, rank, and police station.
2. Ask whether the alleged offense is cognizable or non-cognizable.
3. If the offense carries 7 years or less, insist on compliance with Section 35 BNSS (*Arnesh Kumar* guidelines).
4. Request immediate legal representation under Section 41D CrPC / Section 38 BNSS.`,
    sources: [
      {
        id: 1,
        title: "Arnesh Kumar v. State of Bihar",
        citation: "(2014) 8 SCC 273",
        officialUrl: "https://indiankanoon.org/doc/2982624/",
        section: "Supreme Court of India (Arrest Guidelines)",
        sourceAsOf: "2014-07-02",
      },
      {
        id: 2,
        title: "D.K. Basu v. State of West Bengal",
        citation: "(1997) 1 SCC 416",
        officialUrl: "https://indiankanoon.org/doc/501198/",
        section: "Supreme Court of India (Custodial Protections)",
        sourceAsOf: "1996-12-18",
      },
    ],
  },

  anticipatory_bail: {
    title: "Anticipatory Bail Grounds Under Section 482 BNSS, 2023",
    content: `## Anticipatory Bail Strategy Under Section 482 BNSS, 2023
*(Formerly Section 438 of the Code of Criminal Procedure, 1973)*

Anticipatory bail provides pre-arrest judicial protection to an individual who has reasonable grounds to apprehend arrest for a non-bailable offense. When defending allegations under **Section 318(4) BNS** (Cheating / Fraud), specific legal tests must be pleaded.

---

### Core Legal Grounds for Pre-Arrest Bail Petition

#### 1. Commercial / Civil Transaction Cloaked in Criminal Color
* It is settled law that criminal proceedings cannot be weaponized as an arm-twisting recovery mechanism for commercial disputes.
* **Precedent:** In ***Sushila Aggarwal v. State (NCT of Delhi) (2020) 5 SCC 1***, the 5-Judge Constitution Bench affirmed that anticipatory bail should be granted liberally when complaints arise out of contractual disagreements.

#### 2. Absence of Fraudulent Intention at Inception
* To sustain a charge under Section 318(4) BNS, the dishonest intention must exist **at the very inception** of the transaction. Mere subsequent breach of contract or delay in delivery does not constitute cheating.

#### 3. Documentary Nature of Evidence & No Custodial Need
* The dispute rests entirely on invoices, emails, bank transfers, and agreements—all of which are digital or documentary.
* Since all records are accessible and preserved, **custodial interrogation is completely redundant**.

#### 4. No Flight Risk & Roots in Society
* The applicant is a respectable citizen with permanent residence, family dependents, and no prior criminal antecedents.
* The applicant explicitly undertakes to abide by all conditions under Section 482(2) BNSS and join the investigation whenever summoned.

---

### Jurisdiction & Procedure:
* **Filing:** Can be filed before either the **Court of Session** or the **High Court**.
* **Interim Protection:** The court may grant ad-interim protection pending final hearing of the bail application.`,
    sources: [
      {
        id: 1,
        title: "Sushila Aggarwal v. State (NCT of Delhi)",
        citation: "(2020) 5 SCC 1",
        officialUrl: "https://indiankanoon.org/doc/146059639/",
        section: "Supreme Court of India (Constitution Bench on Pre-Arrest Bail)",
        sourceAsOf: "2020-01-29",
      },
      {
        id: 2,
        title: "Bharatiya Nagarik Suraksha Sanhita, 2023",
        citation: "Act No. 46 of 2023",
        officialUrl: "https://www.indiacode.nic.in",
        section: "Section 482 (Direction for grant of bail to person apprehending arrest)",
        sourceAsOf: "2024-07-01",
      },
    ],
  },

  ipc_bns_comparison: {
    title: "Statutory Cross-Mapping: Section 420 IPC vs Section 318(4) BNS",
    content: `## Statutory Transition: Section 420 IPC vs. Section 318(4) BNS

With the enactment of the **Bharatiya Nyaya Sanhita, 2023 (BNS)** effective from **July 1, 2024**, the offense of cheating and dishonestly inducing delivery of property has been restructured.

---

### Comparative Analysis Table

| Parameter | Indian Penal Code (IPC), 1860 | Bharatiya Nyaya Sanhita (BNS), 2023 |
| :--- | :--- | :--- |
| **Section** | **Section 420** | **Section 318(4)** |
| **Offense Definition** | Cheating and dishonestly inducing delivery of property, or altering/destroying valuable security. | Substantively identical formulation incorporated into Chapter XVIII (Offences Against Property). |
| **Prescribed Punishment** | Imprisonment up to **7 years and fine**. | Imprisonment up to **7 years and fine**. |
| **Cognizability** | Cognizable | Cognizable |
| **Bail Status** | Non-Bailable | Non-Bailable |
| **Triable By** | Magistrate of the First Class | Magistrate of the First Class |
| **Petty Theft Alternative** | No community service option in IPC. | First-time petty theft under ₹5,000 allows **community service** under Section 303(2) BNS. |

---

### Which Law Applies to Your Case?

* **Date of Offense is the Sole Determinant:**
  * **Committed on or before June 30, 2024:** Governed by **Section 420 IPC** and investigated under **CrPC, 1973**.
  * **Committed on or after July 1, 2024:** Governed by **Section 318(4) BNS** and investigated under **BNSS, 2023**.
* **Retrospective Prohibition (Article 20(1)):**
  Under Article 20(1) of the Constitution of India, criminal statutes cannot be applied retrospectively. No person can be subjected to a penalty greater than that which might have been inflicted under the law in force at the time of the commission of the offense.`,
    sources: [
      {
        id: 1,
        title: "Bharatiya Nyaya Sanhita, 2023",
        citation: "Act No. 45 of 2023",
        officialUrl: "https://www.indiacode.nic.in",
        section: "Section 318(4) (Cheating and dishonestly inducing delivery of property)",
        sourceAsOf: "2024-07-01",
      },
      {
        id: 2,
        title: "Constitution of India",
        citation: "Article 20(1)",
        officialUrl: "https://www.indiacode.nic.in",
        section: "Protection in respect of conviction for offences",
        sourceAsOf: "1950-01-26",
      },
    ],
  },
};

/**
 * Matches a user query against known demo queries to return a verified response.
 */
export function getDemoResponse(query: string): DemoAnswer | null {
  const q = query.toLowerCase();

  if (q.includes("fir") && (q.includes("refus") || q.includes("stolen") || q.includes("vehicle") || q.includes("173"))) {
    return DEMO_RESPONSES.fir_refusal;
  }
  if (q.includes("arrest") || q.includes("warrant") || q.includes("d.k. basu") || q.includes("35 bnss") || q.includes("41a")) {
    return DEMO_RESPONSES.arrest_rights;
  }
  if (q.includes("anticipatory bail") || (q.includes("bail") && (q.includes("482") || q.includes("438")))) {
    return DEMO_RESPONSES.anticipatory_bail;
  }
  if (q.includes("420") || q.includes("318") || (q.includes("ipc") && q.includes("bns"))) {
    return DEMO_RESPONSES.ipc_bns_comparison;
  }

  return null;
}
