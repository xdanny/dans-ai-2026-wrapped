//! Two retail files with two runs each. Bits 0 and 1 belong to the first sample,
//! bits 2 and 3 to the second sample. The low bit in each pair is the first run.
//! Build with rustc --edition=2021 --target wasm32-unknown-unknown --crate-type=cdylib -C opt-level=z -C panic=abort -C strip=symbols compare.rs -o compare.wasm
//! Run native tests with rustc --edition=2021 --test compare.rs -o /tmp/wrapped-tests && /tmp/wrapped-tests
#![cfg_attr(target_arch = "wasm32", no_std)]

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn abort(_: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

fn twice(bits: u32) -> u32 {
    (bits & (bits >> 1) & 0b0101).count_ones()
}

/// Six three-bit counts, from low to high. Only the distilled skill passed,
/// only the comparison passed, both passed, both failed, then the number
/// of files with each one-sided outcome on both runs.
#[no_mangle]
pub extern "C" fn compare(skill: u32, other: u32, rounds: u32) -> u32 {
    let mask = match rounds {
        1 => 0b0101,
        2 => 0b1010,
        3 => 0b1111,
        _ => return 0,
    };
    let wins = skill & !other & mask;
    let losses = other & !skill & mask;
    wins.count_ones()
        | (losses.count_ones() << 3)
        | ((skill & other & mask).count_ones() << 6)
        | ((!(skill | other) & mask).count_ones() << 9)
        | (twice(wins) << 12)
        | (twice(losses) << 15)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn unpack(value: u32) -> [u32; 6] {
        core::array::from_fn(|i| (value >> (i * 3)) & 7)
    }

    #[test]
    fn only_four_attempts_count() {
        assert_eq!(unpack(compare(u32::MAX, 0, 3)), [4, 0, 0, 0, 2, 0]);
        assert_eq!(unpack(compare(0, u32::MAX, 1)), [0, 2, 0, 0, 0, 0]);
        assert_eq!(unpack(compare(u32::MAX, u32::MAX, 2)), [0, 0, 2, 0, 0, 0]);
        assert_eq!(unpack(compare(0, 0, 3)), [0, 0, 0, 4, 0, 0]);
        assert_eq!(compare(0, 0, 0), 0);
        assert_eq!(compare(15, 15, 4), 0);
    }

    #[test]
    fn repeat_means_the_same_file() {
        assert_eq!(unpack(compare(0b0110, 0, 3)), [2, 0, 0, 2, 0, 0]);
        assert_eq!(unpack(compare(0b0011, 0b1100, 3)), [2, 2, 0, 0, 1, 1]);
        assert_eq!(unpack(compare(0b0101, 0b1010, 1)), [2, 0, 0, 0, 0, 0]);
        assert_eq!(unpack(compare(0b0101, 0b1010, 2)), [0, 2, 0, 0, 0, 0]);
    }

    #[test]
    fn all_masks_match_a_file_by_file_count() {
        for skill in 0..16 {
            for other in 0..16 {
                for rounds in 1..=3 {
                    let mut expected = [0; 6];
                    for file in 0..2 {
                        let mut first = None;
                        for rep in 0..2 {
                            if rounds & (1 << rep) == 0 {
                                continue;
                            }
                            let bit = 1 << (file * 2 + rep);
                            let outcome = match (skill & bit != 0, other & bit != 0) {
                                (true, false) => 0,
                                (false, true) => 1,
                                (true, true) => 2,
                                (false, false) => 3,
                            };
                            expected[outcome] += 1;
                            if first == Some(outcome) && outcome < 2 {
                                expected[outcome + 4] += 1;
                            }
                            first = Some(outcome);
                        }
                    }
                    assert_eq!(unpack(compare(skill, other, rounds)), expected);
                }
            }
        }
    }
}
