// written by sync.sh
macro_rules! settings {
    ($base:expr, $quote:expr, $period:expr, $start:expr) => {
        ($base, $quote, $period, ORDER, 0u64, IMBALANCE, $start, 1u32)
    };
}
