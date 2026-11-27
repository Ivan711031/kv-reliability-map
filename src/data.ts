// KV Cache Reliability — 研究地圖資料
// 四層：問題 (problem) → 方法 (method) → 論文 (paper) → 點擊展開細節
// 查證標記：read = 讀過全文或相關章節；abstract = 只讀 abstract / 二手摘要；unverified = 只看到標題或搜尋片段

export type Verify = 'read' | 'abstract' | 'unverified';

export interface Problem {
  id: string;
  title: string;
  subtitle: string;
  question: string;
  approaches: string;
  maturity: string; // 研究成熟度
  status: string; // 現況（便條紙標題下的一句話）
  detail: string[]; // 詳細內容
}

export interface Method {
  id: string;
  problem: string;
  title: string;
  note: string;
  related?: boolean; // 非 KV 專用、但方法相近的相關工作
  status: string;
  detail: string[];
}

export interface Stat {
  v: string; // 數值
  l: string; // 說明
}

export interface Paper {
  id: string;
  method: string;
  title: string;
  short: string;
  venue: string;
  year: number;
  problem: string;
  approach: string;
  objective: string;
  verify: Verify;
  stats?: Stat[]; // 卡片上顯示的關鍵數據（1–3 項）
  figure?: { src: string; caption: string }; // 取自原論文的代表圖表（public/figs/）
  url: string;
  sourceLabel: string;
  // 點擊展開
  faultModel?: string;
  findings: string[];
  takeaway?: string;
  caveat?: string;
}

export interface Gap {
  id: string;
  problem: string;
  title: string;
  status: string;
  note: string;
}

const arxiv = (id: string) => `https://arxiv.org/abs/${id}`;
const scholar = (q: string) => `https://scholar.google.com/scholar?q=${encodeURIComponent(q)}`;

export const problems: Problem[] = [
  {
    id: 'integrity',
    title: 'Data Integrity',
    subtitle: '資料完整性',
    question: 'KV Cache 裡面的數值出錯了怎麼辦？',
    approaches: 'Fault Injection、ECC、Checksum',
    maturity: '快速發展',
    status: '研究最活躍。BF16 的 bit / layer / task 層級特性分析與 checksum 都已有直接研究；FP8/FP4、量化 metadata、post-ECC burst 模型仍是空白。',
    detail: [
      '對象：存在 HBM、SRAM、offload 中的 K / V 數值，以及量化 KV 的 scale 等 metadata',
      '威脅：soft error、HBM burst / row 故障、PD 分離傳輸錯誤',
      'KV 是 write-once-read-many：一個錯誤會在之後每一步 decode 被重複讀到',
      'Shared prefix cache 讓一個壞 block 同時影響多個 request',
      'KV 可由 token history 重算，提供其他資料沒有的恢復手段',
    ],
  },
  {
    id: 'safety',
    title: 'Memory Safety',
    subtitle: '記憶體安全性',
    question: '推論框架錯誤地管理 KV Cache 怎麼辦？',
    approaches: 'Runtime Checking、Memory Safety Verification',
    maturity: '新興',
    status: '剛起步。KVGuard（2026-11）是第一個系統性的 KV runtime checker；PD 分離下的 RDMA slot 重用問題已在 SGLang 實際發生。',
    detail: [
      '對象：PagedAttention 的 block table、reference count、slot 配置等 metadata，而不是 KV 數值本身',
      '威脅：serving 框架 bug 造成 use-after-free、讀到未初始化 block、寫入唯讀 block、寫錯 request 的 slot',
      '後果和 SDC 類似：輸出通順但錯誤，而且硬體 ECC 完全看不到',
      '研究 data corruption 時必須先排除這類 metadata 錯誤',
    ],
  },
  {
    id: 'availability',
    title: 'Service Availability',
    subtitle: '服務可用性',
    question: 'GPU 或推論節點故障，KV Cache 遺失怎麼辦？',
    approaches: 'Replication、Checkpointing、Recovery',
    maturity: '相對成熟',
    status: '相對成熟。從 DéjàVu（2024）的完整複製，演進到 GhostServe（2026）的 erasure coding；兩者都只處理 fail-stop，不處理 silent corruption。',
    detail: [
      '對象：GPU 或節點 fail-stop 時遺失的 KV cache（系統知道出錯）',
      '目標：不必從頭重算 request，縮短 recovery 時間，並降低平時的備份開銷',
      '手段：KV replication / streaming、erasure-coded checkpoint、部分重算',
      '可借鏡處：SDC 偵測到之後，也需要同樣的 KV 恢復機制',
    ],
  },
];

export const methods: Method[] = [
  // Data Integrity
  { id: 'm-fi', problem: 'integrity', title: 'Fault Injection 特性分析', note: '量化 bit flip 對輸出、任務正確性與跨 request 的影響' , status: '已有多篇直接研究。共識是 exponent 高位最危險；但平均而言 KV 比 weights 耐錯（LLMFI），關鍵在尾端風險。', detail: ['在 vLLM / PyTorch 對 KV 注入 bit flip，觀察輸出改變、任務正確性與跨 request 擴散', '指標從 token mismatch、PPL，逐漸改成 task-level correctness', '尚缺：FP8/FP4 KV、量化 scale、HBM burst 等實際故障模式'] },
  { id: 'm-detect', problem: 'integrity', title: 'Checksum 偵測', note: '在讀取或排程時驗證 KV block 是否被破壞' , status: '只有 Yamamoto & Matsuura 的軟體 block checksum；只偵測不修復，粒度粗。', detail: ['KV block 寫入時計算 checksum，讀取或排程重用時驗證', 'KV 寫一次讀多次，checksum 成本可以攤提', '尚缺：token / element 粒度、偵測後的修復動作、硬體實作'] },
  { id: 'm-ecc', problem: 'integrity', title: '選擇性 / 分級保護', note: '依 bit、layer、token 重要性配置不同強度的保護' , status: 'Layer-selective ECC（APCCAS\'26）與 CIM token-aware 保護已出現；runtime 動態調整與量化 KV 尚未涵蓋。', detail: ['依 bit 位置、layer、token 重要性（attention sink、最近 token）分配保護強度', '目標：用遠低於全面 ECC 的成本，換到大部分的可靠度', '可延伸：依 retention time、reference count、重用頻率動態分配'] },
  { id: 'm-prevent', problem: 'integrity', title: '硬體預防（refresh）', note: '降低 eDRAM retention error 的發生率' , status: 'Kelle（MICRO\'25）是代表；只預防，沒有偵測或修復。', detail: ['針對 eDRAM 等需要 refresh 的記憶體', '重要 token 與 MSB 刷新得較勤，從源頭降低 retention error', '代價是 refresh 能耗，需要和能效一起權衡'] },
  { id: 'm-dnnecc', problem: 'integrity', title: 'DNN 記憶體近似 ECC', note: '非 KV 專用：weights / tensors 的語意化 ECC', related: true , status: '硬體 ECC 研究很成熟（RangeGuard、UEP、REACH），但都沒有專門處理 KV。', detail: ['針對 DNN weights / tensors 的語意化或近似 ECC：保護數值範圍、bit-plane，或依資料型別分級', '都在儲存端運作，沒有利用 KV 在 attention 中的角色', '可借用：data-type tag、range 代表值修正、exponent bit-plane 強保護'] },
  { id: 'm-attn', problem: 'integrity', title: 'Attention 內 ABFT / 值域限制', note: '非 KV 專用：針對計算錯誤，而非儲存中的 KV', related: true , status: '針對計算錯誤已很成熟；用 attention 端訊號偵測「儲存中」的 KV 錯誤尚無人做。', detail: ['在 attention kernel 內用 checksum（ABFT）或值域限制，偵測並修正計算錯誤', '偵測訊號（極端 score、超範圍值、INF/NaN）可借來偵測儲存中的 KV 錯誤', '差異：計算錯誤是一次性的，儲存錯誤會在每一步 decode 重複出現'] },
  // Memory Safety
  { id: 'm-runtime', problem: 'safety', title: 'Runtime KV Safety Checking', note: '檢查 block 釋放、未初始化讀取、越界存取' , status: 'KVGuard 抓到 29/29 個歷史 bug 和 8 個新 bug，vLLM TPOT 開銷只有 3%。', detail: ['在 serving 框架中追蹤每個 KV block 的生命週期與存取權限，攔截非法存取', '類似 GPU 版 sanitizer，但依 KV 語意設計，開銷遠低於通用工具', '涵蓋 vLLM 與 SGLang'] },
  { id: 'm-isolation', problem: 'safety', title: 'Transfer / Slot 隔離', note: 'PD 分離傳輸時避免 KV 被寫到別的 request' , status: '目前只有框架層級的修補（SGLang 2026-10），尚無學術研究。', detail: ['PD 分離時，KV 經 RDMA 從 prefill 節點傳到 decode 節點', 'Request 中止後若傳輸仍在進行，殘留寫入可能落到已被重用的 slot', '需要讓 slot 生命週期與傳輸完成同步；長 context 時風險更高'] },
  // Service Availability
  { id: 'm-replica', problem: 'availability', title: 'KV Replication / Streaming', note: '把 KV 串流備份到別處，故障時接續推論' , status: 'DéjàVu 為代表；完整複製成本高，後續研究轉向編碼。', detail: ['把 KV 持續串流到 CPU 記憶體或其他節點，故障時從副本接續', '也可順便做 prompt / token 分離與 microbatch swapping', '代價：網路頻寬與記憶體開銷'] },
  { id: 'm-ckpt', problem: 'availability', title: 'Erasure-coded Checkpoint', note: '用 RS 編碼降低備份 KV 的成本' , status: 'GhostServe（MLSys\'26）讓 checkpoint 延遲降 2.7×、recovery 延遲降 2.1×。', detail: ['以 erasure code 產生 parity shard 取代完整複製，故障時由 parity 重建遺失的 KV', '以 token chunk 為粒度，配合部分重算做混合恢復', '需要把浮點 KV 視為整數處理，才能套用 XOR / RS 編碼'] },
];

export const papers: Paper[] = [
  // ---------- Data Integrity: Fault Injection ----------
  {
    id: 'yamamoto26',
    method: 'm-fi',
    title: 'Bit-Flip Vulnerability of Shared KV-Cache Blocks in LLM Serving Systems',
    short: 'Shared KV Bit-Flip',
    venue: 'SECRYPT',
    year: 2026,
    problem: 'Shared prefix cache 的 SDC',
    approach: 'vLLM prefix cache 注錯 + 排程時 checksum',
    objective: '揭露錯誤持續累積與跨 request 擴散',
    verify: 'abstract',
    stats: [{ v: '13 / 16', l: 'BF16 bit 位置可造成靜默錯誤輸出' }, { v: '跨 request', l: '錯誤持續擴散到共用 prefix 的請求' }],
    figure: { src: 'figs/yamamoto26.png', caption: '各 BF16 bit 位置注錯後的平均 TCR；exponent 最高位 E7 約 92%，sign bit 約 45%' },
    url: arxiv('2604.17249'),
    sourceLabel: 'arXiv 2604.17249',
    faultModel: 'BF16 KV block 的 single-bit flip（software injection），注入在 vLLM 共用的 prefix cache block',
    findings: [
      'Silent Divergence：16 個 BF16 bit position 中有 13 個能產生「通順但已改變」的輸出',
      'Selective Propagation：錯誤只影響共用同一受損 prefix block 的 requests',
      'Persistent Accumulation：受損 block 沒被 evict 前，後續 requests 會持續受影響',
      '排程階段的 checksum 驗證，在其實驗條件下可偵測所有單一 bit corruption，額外成本很低',
    ],
    takeaway: 'Fault impact 不能只定義在單次 inference，必須放到整個 serving system 來看。',
    caveat: '軟體層、block 粒度，只偵測不修復。',
  },
  {
    id: 'yamamoto26b',
    method: 'm-fi',
    title: 'From Token Changes to Task Failures: Bit Flips in a Shared KV-Cache Block',
    short: 'Token → Task Failure',
    venue: 'Preprint',
    year: 2026,
    problem: '輸出改變是否等於任務失敗？',
    approach: 'vLLM + Qwen3-8B，shared KV software FI',
    objective: '建立 task-level 的 SDC 衡量',
    verify: 'abstract',
    stats: [{ v: '59–60%', l: 'TriviaQA：輸出改變後答錯' }, { v: '1.9–2.3%', l: 'MBPP+：輸出改變後答錯' }],
    figure: { src: 'figs/yamamoto26b.png', caption: '每次 bit flip 的輸出改變率 T 與傷害率 h（bit 6 vs. bit 15），MBPP+、MMLU-Pro、TriviaQA' },
    url: arxiv('2611.22243'),
    sourceLabel: 'arXiv 2611.22243（2026-11-17）',
    faultModel: 'Shared KV block 的 bit flip，比較 Mantissa MSB 與 Sign bit',
    findings: [
      '輸出改變後「原本正確變錯誤」的比例：MBPP+ 為 2.3%（Mantissa MSB）、1.9%（Sign）',
      'TriviaQA 則高達 59%（Mantissa MSB）、60%（Sign）',
      '被破壞的回答和一般答錯長得一樣，從輸出端難以分辨',
    ],
    takeaway: '不同任務對同類 fault 的敏感度差異極大；SDC 指標不能只用 token mismatch 或 perplexity。',
    caveat: '上述比例是「輸出已改變」條件下的比例，不是整體 SDC rate。',
  },
  {
    id: 'llmfi26',
    method: 'm-fi',
    title: 'Not All Errors Are Equal: A Systematic Study of Error Propagation in LLM Inference',
    short: 'LLMFI',
    venue: 'ICS',
    year: 2026,
    problem: 'LLM 推論中的錯誤傳播',
    approach: 'LLMFI 注錯框架，3 LLM × 13 任務',
    objective: '系統性歸納錯誤傳播規律',
    verify: 'read',
    stats: [{ v: '0.23–0.78', l: 'KV 注錯的準確率下降（分）' }, { v: '3 × 13', l: 'LLM × 任務' }, { v: '17', l: '錯誤傳播發現' }],
    figure: { src: 'figs/llmfi26.png', caption: 'KV cache 記憶體注錯（ARC）：三個模型的準確率、Key vs. Value、Phi 逐層準確率' },
    url: arxiv('2606.02430'),
    sourceLabel: 'arXiv 2606.02430',
    faultModel: '對 GPU 記憶體中的 weights / activation / KV 注入 bit flip',
    findings: [
      '涵蓋 3 個 open-weight LLM、13 種任務，歸納 17 項錯誤傳播發現',
      '提出 4 個低成本的軟體可靠性改善方向',
      '直接對 KV 注錯時準確率只掉 0.23–0.78 分，結論是「KV 比 weights 更耐錯」',
    ],
    takeaway: '主要反方證據：研究 KV 可靠度必須聚焦在危險尾端（exponent MSB、burst、attention sink、長 context、shared prefix），而非平均值。',
    caveat: '只讀過 abstract 與 Sec. 5.3。',
  },
  {
    id: 'sun25',
    method: 'm-fi',
    title: 'Demystifying the Resilience of Large Language Model Inference: An End-to-End Perspective',
    short: 'LLM Resilience (SC)',
    venue: 'SC',
    year: 2025,
    problem: '硬體 fault 對完整推論的影響',
    approach: '大規模 bit-flip 實驗，含生成任務',
    objective: 'End-to-end LLM 可靠度特性',
    verify: 'read',
    url: 'https://doi.org/10.1145/3712285.3759803',
    sourceLabel: 'SC 2025 · DOI 10.1145/3712285.3759803',
    faultModel: '假設 GPU registers、cache、memory 都有 ECC 保護（post-ECC 觀點）',
    findings: [
      'Aggregate accuracy 會掩蓋生成文字品質的退化',
      '推理、CoT、MoE 模型更脆弱',
      'SC\'25 投影片的結論之一：量化模型較耐錯',
    ],
    takeaway: '若平台有 HBM ECC（如 H200），軟體注入 single-bit flip 不能直接等同實際 HBM soft error，fault model 要明確區分 No-ECC 與 Post-ECC。',
  },
  {
    id: 'hossain25',
    method: 'm-fi',
    title: 'Can Transformer Memory Be Corrupted?',
    short: 'Transformer Memory Corruption',
    venue: 'Preprint',
    year: 2025,
    problem: 'Cached key 被擾動後的影響',
    approach: '對 cached key 加噪、清零、旋轉',
    objective: '分析 logit 偏移的理論界線',
    verify: 'abstract',
    figure: { src: 'figs/hossain25.png', caption: 'Cache 擾動（MTI）下的下游任務：SST-2 準確率 91.0→69.5、SQuAD F1 77.4→7.2' },
    stats: [{ v: '77.4→7.2', l: 'SQuAD F1（cache 擾動後）' }, { v: '91.0→69.5', l: 'SST-2 準確率' }],
    url: arxiv('2510.17098'),
    sourceLabel: 'arXiv 2510.17098',
    findings: [
      'Logit 偏移與擾動的 Frobenius norm 有關',
      'Cache 擾動（MTI）讓 SST-2 準確率從 91.0 掉到 69.5，SQuAD F1 從 77.4 掉到 7.2',
    ],
    takeaway: '清零在此是攻擊手段，但其理論可用來分析「偵測後清零 / mask」修復的安全性。',
  },
  // ---------- Data Integrity: Detection ----------
  {
    id: 'yamamoto26-ck',
    method: 'm-detect',
    title: 'Scheduling-time Checksum（Yamamoto & Matsuura 提出的防禦）',
    short: 'Block Checksum',
    venue: 'SECRYPT',
    year: 2026,
    problem: 'Shared KV block 靜默損壞',
    approach: 'vLLM 排程時驗證 block checksum',
    objective: '低成本偵測 single-bit corruption',
    verify: 'abstract',
    stats: [{ v: '100%', l: '單一 bit corruption 偵測率（實驗條件）' }, { v: '低', l: '額外成本' }],
    figure: { src: 'figs/yamamoto26-ck.png', caption: '受損 block 未被移除時，100 個連續 request 的累積受影響數；E7（bit 14）幾乎線性上升' },
    url: arxiv('2604.17249'),
    sourceLabel: 'arXiv 2604.17249',
    findings: [
      '在 scheduler 決定重用 prefix block 時驗證 checksum',
      '實驗條件下偵測所有 single-bit corruption，額外成本很低',
    ],
    caveat: '目前唯一的 end-to-end KV 檢查嘗試；但為軟體、block 粒度，不修復。',
  },
  // ---------- Data Integrity: Selective protection ----------
  {
    id: 'apccas26',
    method: 'm-ecc',
    title: 'Layer-Selective ECC Allocation for BF16 KV Cache Reliability in LLM Inference',
    short: 'Layer-Selective ECC',
    venue: 'APCCAS (poster)',
    year: 2026,
    problem: '有限 ECC 預算如何分配',
    approach: '依 attention sink / entropy 選 layer 配 ECC',
    objective: '同成本下降低輸出劣化',
    verify: 'abstract',
    stats: [{ v: '−34.1%', l: 'KL divergence 劣化（vs. bit-position ECC）' }, { v: '25%', l: '記憶體開銷' }],
    url: scholar('Layer-Selective ECC Allocation for BF16 KV Cache Reliability in LLM Inference'),
    sourceLabel: 'APCCAS 2026 accepted abstract',
    faultModel: 'BF16 KV cache bit flip；同時考慮 bit-level 與 layer-level sensitivity',
    findings: [
      '利用 Attention Entropy、Attention Sink Weight 找出較脆弱的 layer，優先配置 ECC',
      '相對傳統 bit-position ECC，KL divergence 劣化降低 34.1%',
      'Memory overhead 25%（28 個 Transformer layers）',
    ],
    takeaway: '「找出脆弱的 bit / layer 再選擇性保護」已有人做，後續工作需要更進一步的貢獻。',
    caveat: '只取得官方接受摘要，無法判斷完整 fault coverage。',
  },
  {
    id: 'cim26',
    method: 'm-ecc',
    title: 'Selective KV Cache Protection on Analog Compute-in-Memory',
    short: 'Selective KV on CIM',
    venue: 'Preprint',
    year: 2026,
    problem: '類比 CIM 噪聲破壞 KV',
    approach: 'Sink 與最近 token 走高精度數位路徑',
    objective: 'Token-aware 保護',
    verify: 'abstract',
    stats: [{ v: '33.91→11.95', l: '噪聲下的 PPL' }],
    figure: { src: 'figs/cim26.png', caption: '類比 CIM 噪聲下各 token 位置的 PPL 劣化（Qwen3-8B）：開頭（sink）與最近的 token 最敏感' },
    url: arxiv('2607.29076'),
    sourceLabel: 'arXiv 2607.29076',
    faultModel: '類比 CIM 噪聲（非 bit flip）',
    findings: ['噪聲下 PPL 從 33.91 降到 11.95'],
    takeaway: '「Sink 很關鍵、token-aware 保護」已有前例；但其依 token 位置靜態分流。',
  },
  // ---------- Data Integrity: Prevention ----------
  {
    id: 'kelle25',
    method: 'm-prevent',
    title: 'Kelle: KV Cache on eDRAM with 2D Adaptive Refresh',
    short: 'Kelle',
    venue: 'MICRO',
    year: 2025,
    problem: 'eDRAM 中 KV 的 retention error',
    approach: '高分 token 與 MSB 更頻繁 refresh',
    objective: 'Edge 加速器的能效與可靠度',
    verify: 'abstract',
    stats: [{ v: '<0.1', l: 'PPL 增加（BER < 1e-3）' }, { v: '3.9×', l: '加速' }, { v: '4.5×', l: '省能' }],
    figure: { src: 'figs/kelle25.png', caption: 'PPL vs. bit-flip 錯誤率：(a) 均勻注錯 (b) 高分 vs. 低分 token (c) MSB vs. LSB' },
    url: arxiv('2510.16040'),
    sourceLabel: 'arXiv 2510.16040',
    faultModel: 'eDRAM retention error',
    findings: [
      'BER < 1e-3 時 PPL 增加 < 0.1',
      '3.9× 加速、4.5× 省能',
    ],
    takeaway: 'KV 專用硬體的最近前作；只做預防，沒有偵測、修復；支持「重要 token / MSB 更敏感」的前提。',
  },
  // ---------- Data Integrity: related DNN ECC ----------
  {
    id: 'rangeguard26',
    method: 'm-dnnecc',
    title: 'RangeGuard: Efficient, Bounded Approximate Error Correction for Reliable DNNs',
    short: 'RangeGuard',
    venue: 'ISCA',
    year: 2026,
    problem: 'DNN 記憶體錯誤',
    approach: 'ECC 保護 Range ID，跨範圍錯誤換代表值',
    objective: '在 HBM sideband 預算內做有界近似修正',
    verify: 'read',
    stats: [{ v: '1e-7', l: '可容忍 BER（Llama-3.1-8B）' }, { v: '1e-10', l: '未保護即崩潰的 BER' }, { v: '−0.008%', l: 'IPC 影響' }],
    figure: { src: 'figs/rangeguard26.png', caption: 'Llama-3.1-8B 在不同 BER 下的準確率：無保護、Weight Nulling、VAPI、RangeGuard（8b SSC / 4b DSC）' },
    url: arxiv('2605.04563'),
    sourceLabel: 'arXiv 2605.04563',
    faultModel: 'Post-on-die-ECC；SE / DAE / 16E / 32E 比例取自 Chung MICRO\'25',
    findings: [
      '16b parity / 256b，與 GPU HBM sideband ECC 相同預算',
      'Llama-3.1-8B 撐到 BER 1e-7；不保護時約 1e-10 就崩潰',
      '讀取 +1 cycle，IPC −0.008%（Accel-Sim，非 LLM workload）',
    ],
    caveat: '全文沒有提到 KV cache；注錯使用 ARC-Easy 等短 context。',
  },
  {
    id: 'uep26',
    method: 'm-dnnecc',
    title: 'Bit-position Unequal Error Protection (Mubarik et al.)',
    short: 'Bit-position UEP',
    venue: 'MICRO',
    year: 2026,
    problem: 'ECC 對所有 bit 一視同仁太浪費',
    approach: 'Per-cacheline data-type tag 選保護等級',
    objective: '降低 ECC 成本',
    verify: 'abstract',
    stats: [{ v: '37.5–62.5%', l: 'ECC 成本節省' }],
    figure: { src: 'figs/uep26.png', caption: 'Double-error 注錯下的 HumanEval pass@1 下降（Llama3、Phi3 × BF16 / FP16 / FP32）' },
    url: arxiv('2607.19623'),
    sourceLabel: 'arXiv 2607.19623',
    findings: ['依 bit 位置分級 ECC，省下 37.5–62.5% ECC 成本'],
    takeaway: 'Data-type tag 可延伸為 KV 專用 tag。',
  },
  {
    id: 'reach',
    method: 'm-dnnecc',
    title: 'REACH: Controller-side RS ECC for LLM Memory',
    short: 'REACH',
    venue: 'Preprint',
    year: 2026,
    problem: '不依賴 HBM on-die ECC 的保護',
    approach: 'Inner RS(36,32) + 長跨度 outer RS',
    objective: '容忍 raw BER 約 1e-3',
    verify: 'abstract',
    stats: [{ v: '~1e-3', l: '可容忍 raw BER' }],
    figure: { src: 'figs/reach.png', caption: '不同 raw BER 下的有效吞吐量（上）與 decoding failure rate（下）：REACH vs. On-die ECC vs. Naive long ECC' },
    url: arxiv('2512.18152'),
    sourceLabel: 'arXiv 2512.18152 / 2609.10861',
    findings: [
      'Exponent bit-plane 全保護',
      '明確利用 decode 讀多寫少的特性',
    ],
    caveat: '沒有單獨處理 KV。',
  },
  // ---------- Data Integrity: related attention ABFT ----------
  {
    id: 'fttransformer',
    method: 'm-attn',
    title: 'FT-Transformer / EFTA: Fault-tolerant Flash Attention',
    short: 'FT-Transformer',
    venue: 'Preprint',
    year: 2025,
    problem: 'Attention kernel 計算錯誤',
    approach: 'Tensor checksum + SNVR 值域限制',
    objective: '推論 attention 的容錯',
    verify: 'abstract',
    stats: [{ v: '13.9%', l: '平均容錯開銷' }, { v: '3.69–7.56×', l: '快於 decoupled 容錯方法' }],
    figure: { src: 'figs/fttransformer.png', caption: 'EFTA 在 GPT2、BERT、T5 上的錯誤偵測與修正開銷（3.9%–11.3%）' },
    url: arxiv('2504.02211'),
    sourceLabel: 'arXiv 2504.02211',
    findings: [
      '在推論 attention kernel 內做 selective neuron value restriction',
      '平均容錯開銷 13.9%，比 decoupled 容錯方法快 3.69–7.56×',
    ],
    caveat: '針對計算錯誤，GPU 軟體實作，不處理儲存中的 KV。',
  },
  {
    id: 'globalclipper',
    method: 'm-attn',
    title: 'Global Clipper: Range Restriction in Self-Attention',
    short: 'Global Clipper',
    venue: 'Preprint',
    year: 2024,
    problem: 'Transformer activation 計算錯誤',
    approach: '離線 profile 邊界，超出或 INF/NaN 設為 0',
    objective: '低成本容錯',
    verify: 'abstract',
    stats: [{ v: '≈0%', l: 'faulty inference 比例' }, { v: '81.6→86.9', l: 'AP50 恢復（DINO-DETR, KITTI）' }],
    figure: { src: 'figs/globalclipper.png', caption: 'DINO-DETR 在不同防護方法下的錯誤偵測比例（IVMOD）：Global Clipper 降到 0–2.8%' },
    url: arxiv('2406.03229'),
    sourceLabel: 'arXiv 2406.03229',
    findings: [
      '「Attention 內超範圍就清零」最接近的前作',
      'Faulty inference 降到約 0%；DINO-DETR（KITTI）AP50 在 weight fault 下由 86.9 掉到 81.6，加上 Global Clipper 後恢復原值',
      'Lite-DETR 上需改用 Global Hybrid Clipper（activation 用 Clipper、self-attention linear 用 Ranger）',
    ],
    caveat: '針對 ViT、activation、計算錯誤，軟體實作。',
  },
  {
    id: 'flashabft',
    method: 'm-attn',
    title: 'Flash-ABFT: Online Checksum for the Attention Chain',
    short: 'Flash-ABFT',
    venue: 'SOCC',
    year: 2025,
    problem: 'Attention datapath fault',
    approach: 'QKᵀ→softmax→V 單一 online checksum',
    objective: '硬體層級偵測',
    verify: 'abstract',
    stats: [{ v: '+5.3%', l: '面積開銷' }],
    figure: { src: 'figs/flashabft.png', caption: '28nm 下加入線上偵測邏輯後的面積與功耗開銷（16 / 32 parallel blocks）' },
    url: arxiv('2507.16676'),
    sourceLabel: 'arXiv 2507.16676',
    findings: ['面積 +5.3%'],
    caveat: '只偵測 datapath fault，不做修復。',
  },
  // ---------- Memory Safety ----------
  {
    id: 'kvguard26',
    method: 'm-runtime',
    title: 'KVGuard: A KV Cache Safety Checker for LLM Serving Systems',
    short: 'KVGuard',
    venue: 'Preprint',
    year: 2026,
    problem: 'KV cache 管理的軟體 bug',
    approach: 'PagedAttention runtime safety checker',
    objective: '偵測 use-after-free、未初始化讀取等',
    verify: 'abstract',
    stats: [{ v: '29 / 29', l: '歷史 KV bug 覆蓋' }, { v: '8', l: '新發現 bug' }, { v: '3.0%', l: 'vLLM TPOT 開銷' }],
    figure: { src: 'figs/kvguard26.png', caption: 'vLLM / SGLang 上 Baseline vs. KVGuard 的 TPOT 與 TTFT（不同 request rate）' },
    url: arxiv('2611.06138'),
    sourceLabel: 'arXiv 2611.06138（2026-11-04）',
    faultModel: '軟體錯誤（metadata corruption），不是硬體 bit flip',
    findings: [
      '涵蓋 29 / 29 個歷史 KV cache bugs',
      '發現 8 個未知 bugs',
      'vLLM TPOT overhead 3.0%',
      'KV cache memory overhead ≤ 0.11%',
    ],
    takeaway: '在 vLLM 實作 reliability framework 時，須區分 data corruption 與 metadata corruption。',
  },
  {
    id: 'sglang-slot',
    method: 'm-isolation',
    title: 'SGLang Security Update：PD 分離下的 KV slot 重用問題',
    short: 'SGLang Slot Reuse',
    venue: 'LMSYS blog',
    year: 2026,
    problem: '被中止 request 的 RDMA 寫入殘留',
    approach: '修補 slot 生命週期管理',
    objective: '避免 KV 被寫進別的 request',
    verify: 'abstract',
    url: 'https://lmsys.org/blog/',
    sourceLabel: 'lmsys blog（2026-10-26）',
    findings: [
      '被中止的 request 留下仍在進行的 RDMA 寫入，slot 被重用後可能寫進另一個 request 的 cache',
      '長 context 時更容易發生；這類錯誤 ECC 完全看不到',
    ],
    caveat: '只讀到前言，非同儕審查論文。',
  },
  // ---------- Service Availability ----------
  {
    id: 'dejavu24',
    method: 'm-replica',
    title: 'DéjàVu: KV-cache Streaming for Fast, Fault-tolerant Generative LLM Serving',
    short: 'DéjàVu',
    venue: 'ICML',
    year: 2024,
    problem: 'GPU / worker failure',
    approach: 'KV cache replication & streaming',
    objective: 'Fast inference recovery',
    verify: 'abstract',
    stats: [{ v: '2×', l: '吞吐量（vs. FasterTransformer，無故障）' }, { v: '1.54×', l: '故障下 microbatch 延遲降低' }],
    figure: { src: 'figs/dejavu24.png', caption: '在第 1200 個 token 發生故障時，單一 microbatch 的累積延遲：DéjàVu vs. Baseline' },
    url: arxiv('2403.01876'),
    sourceLabel: 'arXiv 2403.01876',
    faultModel: 'Fail-stop：GPU 或 distributed worker 故障（系統知道出錯）',
    findings: [
      '把 KV cache 串流複製到其他位置，故障後不必從頭重算整個 request',
      '無故障時，pipeline parallel 吞吐量最高為 FasterTransformer 的 2×；microbatch swapping 最高再提升 1.8×',
      '發生故障時，microbatch 延遲比非容錯系統低 1.54×',
      '與 SDC 研究的差異：目標是快速恢復服務，而非資料正確性',
    ],
    takeaway: '研究 KV fault recovery 時可參考其系統設計。',
  },
  {
    id: 'ghostserve26',
    method: 'm-ckpt',
    title: 'GhostServe: Erasure-coded KV Checkpointing',
    short: 'GhostServe',
    venue: 'MLSys',
    year: 2026,
    problem: 'Fail-stop 後的 KV 遺失',
    approach: 'KV 以 RS erasure code 做 checkpoint',
    objective: '降低備份成本',
    verify: 'abstract',
    stats: [{ v: '2.7×', l: 'checkpoint 延遲降低' }, { v: '2.1×', l: 'recovery 延遲降低' }],
    figure: { src: 'figs/ghostserve26.png', caption: '五個模型在不同輸入長度下的 prefill / decode 延遲、I/O 開銷與 recovery 時間' },
    url: arxiv('2605.00831'),
    sourceLabel: 'arXiv 2605.00831',
    findings: [
      '只在 host memory 存 erasure-coded parity shard，不做完整複製；GPU kernel 支援 XOR、RDP、Reed-Solomon',
      '以 token chunk 為粒度保護，混合恢復：最前段重算、其餘由 parity 重建',
      'Checkpoint 延遲最多降低 2.7×、recovery 延遲最多降低 2.1×（實作於 SGLang）',
    ],
    caveat: '針對 fail-stop，不處理 silent error。',
  },
];

export const gaps: Gap[] = [
  { id: 'g-lowprec', problem: 'integrity', title: 'FP8 / FP4 KV Cache 可靠度', status: '相關研究較少', note: '量化是改善還是惡化 end-to-end 可靠度？bit 數減少 vs. 每個 bit 影響變大。' },
  { id: 'g-scale', problem: 'integrity', title: 'Quantization Scale / Metadata', status: '尚無充分直接研究', note: 'Shared scale 一壞影響整個 group；只保護極少量 metadata 能否大幅提升可靠度？' },
  { id: 'g-postecc', problem: 'integrity', title: 'Realistic Post-ECC Fault Model', status: '尚無充分直接研究', note: '現有研究多為 single-bit；HBM burst（16E/32E/FC/row）打 KV 的影響未知。' },
  { id: 'g-retention', problem: 'integrity', title: 'Retention-aware Protection', status: '值得深入', note: '依保存時間、reference count、未來重用度動態分配保護。' },
  { id: 'g-recovery', problem: 'integrity', title: 'SDC-aware Partial Recomputation', status: '值得深入', note: 'KV 可由 token history 重建，但 layer/token 相依與 rollback 使最小化 recovery cost 成為難題。' },
];

export const verifyLabel: Record<Verify, string> = {
  read: '讀過全文',
  abstract: '摘要',
  unverified: '未查證',
};
