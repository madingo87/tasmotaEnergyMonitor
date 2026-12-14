#!/bin/bash

#https://tasmota.github.io/docs/Commands/#power-monitoring
#energy=$(curl 'http://192.168.0.90/cm?cmnd=EnergyTotal')
date=$(date +%Y-%m-%d)
data_file="/home/martin/projects/energy_tool/data/energy_data_${date}.csv"
sum_file="/home/martin/projects/energy_tool/data/energy_sum.csv"

if [[ "$1" == "-i" || "$1" == "--info" ]]; then
    status=$(curl -s 'http://192.168.0.90/cm?cmnd=Status%208')
    jq -r '.StatusSNS | "Time: \(.Time), TotalStart: \(.ENERGY.TotalStartTime), Current Power: \(.ENERGY.Power) W, Total: \(.ENERGY.Total) kWh, Yesterday: \(.ENERGY.Yesterday) kWh, Today: \(.ENERGY.Today) kWh"' <<< $status
    exit 0
fi

echo "Starting energy data collection..."
echo "Time,TotalStartTime,Power,Total,Yesterday,Today" > $data_file

last_value=-1
thresh=2
while true; do
    status=$(curl -s 'http://192.168.0.90/cm?cmnd=Status%208')

    # current_value=$(jq -r '.StatusSNS | "\(.ENERGY.Power)"' <<< $status)
    # if [[ "$last_value" < "$thresh" ]] && [[ "$current_value" < "$thresh" ]] ; then
    #     last_value=$current_value
    #     sleep 1
    #     echo "skip"
    #     continue
    # fi
    last_value=$current_value

    jq -r '.StatusSNS | "\(.Time),\(.ENERGY.Power)"' <<< $status >> $data_file
    currenttime=$(date +%H:%M)
    if [[ "$currenttime" > "17:30" ]]; then
        # echo "Time,TotalStartTime,Power,Total,Yesterday,Today" > $sum_file
        jq -r '.StatusSNS | "\(.Time),\(.ENERGY.TotalStartTime),\(.ENERGY.Total),\(.ENERGY.Yesterday),\(.ENERGY.Today)"' <<< $status >> $sum_file
        echo "EOD -> Shutting down collector now!"
        exit 0
    fi
    
    sleep 5
done
