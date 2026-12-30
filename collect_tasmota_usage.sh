#!/bin/bash
set -e

status_url=${TASMOTA_STATUS_URL:-'http://192.168.0.90/cm?cmnd=Status%208'}

fetch_status() {
    curl --fail --silent --show-error --max-time 5 -- "$status_url"
}

if [[ "${1:-}" == "-i" || "${1:-}" == "--info" ]]; then
    status=$(fetch_status)
    jq -er '.StatusSNS | select(. != null) | "Time: \(.Time), TotalStart: \(.ENERGY.TotalStartTime), Current Power: \(.ENERGY.Power) W, Total: \(.ENERGY.Total) kWh, Yesterday: \(.ENERGY.Yesterday) kWh, Today: \(.ENERGY.Today) kWh"' <<< "$status"
    exit 0
fi

data_dir=${DATA_DIR:-"$(dirname -- "$0")/data"}
day=$(date +%Y-%m-%d)
data_file="$data_dir/energy_data_${day}.csv"
sum_file="$data_dir/energy_sum.csv"

mkdir -p -- "$data_dir"
if [[ ! -s "$data_file" ]]; then
    printf 'Time,Power\n' >> "$data_file"
fi

echo 'Starting energy data collection...'

while true; do
    if status=$(fetch_status) && sample=$(jq -er '
        .StatusSNS
        | select((.Time | strings | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"))
            and (.ENERGY.Power | type == "number"))
        | [.Time, .ENERGY.Power] | @csv
    ' <<< "$status"); then
        printf '%s\n' "$sample" >> "$data_file"
    else
        sample=''
        echo 'Could not collect a valid Tasmota reading.' >&2
    fi

    currenttime=$(date +%H:%M)
    if [[ "$currenttime" > "17:30" ]]; then
        if [[ -z "$sample" ]] || ! summary=$(jq -er '
            .StatusSNS | .ENERGY as $energy
            | select(($energy.TotalStartTime | type == "string" and length > 0)
                and ([$energy.Total, $energy.Yesterday, $energy.Today] | all(type == "number")))
            | [.Time, $energy.TotalStartTime, $energy.Total, $energy.Yesterday, $energy.Today] | @csv
        ' <<< "$status"); then
            echo 'Could not collect a valid end-of-day Tasmota summary.' >&2
            exit 1
        fi
        printf '%s\n' "$summary" >> "$sum_file"
        echo 'End of day. Stopping collection.'
        exit 0
    fi

    sleep 5
done
